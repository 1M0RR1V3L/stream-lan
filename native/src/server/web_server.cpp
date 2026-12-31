#include "server/web_server.hpp"

#include <civetweb.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <iostream>
#include <nlohmann/json.hpp>
#include <stdexcept>
#include <string_view>

#include "random_id.hpp"
#include "server/control_auth.hpp"
#include "server/control_page.hpp"
#include "server/web_assets.hpp"

namespace stream_lan::server {

namespace {

using signaling::ConnectionId;

// A browser sends one frame per message, but a fragmented one is still accepted up to
// the room's own limit plus room for the frame that crosses it.
constexpr std::size_t kMaxFragments = 128 * 1024;
constexpr int kFin = 0x80;
constexpr int kOpcode = 0x0F;

struct Response {
  int status;
  std::string_view type;
  std::string_view cache;
  std::span<const unsigned char> body;
};

std::string_view content_type(std::string_view path) {
  static constexpr std::array<std::pair<std::string_view, std::string_view>, 10> types{{
      {".html", "text/html; charset=utf-8"},
      {".js", "text/javascript; charset=utf-8"},
      {".css", "text/css; charset=utf-8"},
      {".svg", "image/svg+xml"},
      {".png", "image/png"},
      {".ico", "image/x-icon"},
      {".json", "application/json"},
      {".webmanifest", "application/manifest+json"},
      {".woff2", "font/woff2"},
      {".txt", "text/plain; charset=utf-8"},
  }};

  for (const auto& [extension, type] : types) {
    if (path.ends_with(extension)) {
      return type;
    }
  }

  return "application/octet-stream";
}

const WebAsset* find_asset(std::string_view path) {
  const auto assets = web_assets();
  const auto it = std::find_if(assets.begin(), assets.end(),
                               [path](const WebAsset& asset) { return asset.path == path; });

  return it != assets.end() ? &*it : nullptr;
}

// The routes of web/caddy/routes: fingerprinted assets cache for a year and never fall
// back, so a stale hash is a 404 instead of index.html cached as immutable.
Response route(std::string_view path) {
  static constexpr std::string_view missing =
      "This host was built without the web app: run `mise exec -- pnpm build`, then build "
      "the host again.\n";
  const std::span<const unsigned char> missing_body(
      reinterpret_cast<const unsigned char*>(missing.data()), missing.size());

  if (web_assets().empty()) {
    return {503, "text/plain; charset=utf-8", "no-cache", missing_body};
  }

  if (const auto* asset = find_asset(path == "/" ? "/index.html" : path)) {
    const bool fingerprinted = path.starts_with("/assets/");
    return {200, content_type(asset->path),
            fingerprinted ? "public, max-age=31536000, immutable" : "no-cache", asset->bytes};
  }

  if (path.starts_with("/assets/")) {
    return {404, "text/plain; charset=utf-8", "no-cache", {}};
  }

  // Client-side routes such as /r/<code> load the SPA, which reads the path itself.
  const auto* index = find_asset("/index.html");
  return {200, "text/html; charset=utf-8", "no-cache",
          index != nullptr ? index->bytes : missing_body};
}

ConnectionId id_of(const mg_connection* connection) {
  return static_cast<ConnectionId>(
      reinterpret_cast<std::uintptr_t>(mg_get_user_connection_data(connection)));
}

void send_response(mg_connection* connection, int status, std::string_view type,
                   std::string_view cache, std::string_view body, bool include_body) {
  mg_printf(connection,
            "HTTP/1.1 %d %s\r\nContent-Type: %.*s\r\nContent-Length: %zu\r\n"
            "Cache-Control: %.*s\r\nX-Content-Type-Options: nosniff\r\n"
            "Referrer-Policy: no-referrer\r\n\r\n",
            status, mg_get_response_code_text(connection, status), static_cast<int>(type.size()),
            type.data(), body.size(), static_cast<int>(cache.size()), cache.data());

  if (include_body && !body.empty()) {
    mg_write(connection, body.data(), body.size());
  }
}

std::string_view control_header_token(const mg_connection* connection) {
  if (const char* token = mg_get_header(connection, "X-Control-Token")) {
    return token;
  }

  if (const char* auth = mg_get_header(connection, "Authorization")) {
    const std::string_view value(auth);
    constexpr std::string_view kBearer = "Bearer ";

    if (value.starts_with(kBearer)) {
      return value.substr(kBearer.size());
    }
  }

  return {};
}

}  // namespace

WebServer::WebServer(int port, signaling::RoomSetup setup, Host& host, ControlCallbacks control)
    : host_(host),
      control_(std::move(control)),
      room_(std::move(setup), [] { return random_id("peer_", kIdAlphabet, 21); }) {
  mg_init_library(0);
  const std::string ports = std::to_string(port);
  // ponytail: one civetweb thread per open WebSocket; 16 covers a full room (8 viewers)
  // plus page loads. A room limit above that needs more threads or an event loop.
  std::array<const char*, 11> options{
      "listening_ports", ports.c_str(), "num_threads", "16", "request_timeout_ms", "10000",
      // A sleeping laptop never sends a close frame.
      "enable_websocket_ping_pong", "yes", "websocket_timeout_ms", "30000", nullptr};
  mg_callbacks callbacks{};
  context_ = mg_start(&callbacks, nullptr, options.data());

  if (context_ == nullptr) {
    mg_exit_library();
    throw std::runtime_error("could not listen on port " + ports + " (already in use?)");
  }

  mg_set_websocket_handler(context_, "/ws", nullptr, on_ready, on_data, on_close, this);
  mg_set_request_handler(context_, "/control", on_control, this);
  mg_set_request_handler(context_, "/", on_request, this);
}

WebServer::~WebServer() {
  mg_stop(context_);
  mg_exit_library();
}

void WebServer::from_host(const std::string& frame) {
  signaling::Effects effects;
  {
    const std::lock_guard lock(room_mutex_);
    effects = room_.from_host(frame);
  }
  carry_out(effects);
}

int WebServer::on_request(mg_connection* connection, void* /*self*/) {
  const mg_request_info* request = mg_get_request_info(connection);
  const std::string_view method = request->request_method;

  if (method != "GET" && method != "HEAD") {
    mg_send_http_error(connection, 405, "%s", "Only GET and HEAD are served here.\n");
    return 405;
  }

  const Response response = route(request->local_uri);
  const std::string_view body(reinterpret_cast<const char*>(response.body.data()),
                              response.body.size());
  send_response(connection, response.status, response.type, response.cache, body, method == "GET");

  return response.status;
}

int WebServer::on_control(mg_connection* connection, void* self) {
  const mg_request_info* request = mg_get_request_info(connection);
  const std::string_view path = request->local_uri != nullptr ? request->local_uri : "/";

  if (path != "/control" && !path.starts_with("/control/")) {
    return on_request(connection, self);
  }

  return static_cast<WebServer*>(self)->handle_control(connection, *request);
}

int WebServer::handle_control(mg_connection* connection, const mg_request_info& request) {
  const std::string_view path = request.local_uri != nullptr ? request.local_uri : "/";
  const std::string_view method = request.request_method != nullptr ? request.request_method : "";
  const std::string_view query = request.query_string != nullptr ? request.query_string : "";

  if (!is_control_authorized(request.remote_addr, query, control_header_token(connection),
                             control_.token)) {
    send_response(connection, 404, "text/plain; charset=utf-8", "no-store", "Not found.\n",
                  method != "HEAD");
    return 404;
  }

  if (path == "/control") {
    if (method != "GET" && method != "HEAD") {
      mg_send_http_error(connection, 405, "%s", "Only GET and HEAD are served here.\n");
      return 405;
    }

    send_response(connection, 200, "text/html; charset=utf-8", "no-store", kControlPageHtml,
                  method == "GET");
    return 200;
  }

  if (path == "/control/status") {
    if (method != "GET" && method != "HEAD") {
      mg_send_http_error(connection, 405, "%s", "Only GET and HEAD are served here.\n");
      return 405;
    }

    send_response(connection, 200, "application/json", "no-store", control_status_json(),
                  method == "GET");
    return 200;
  }

  if (path == "/control/source") {
    if (method != "POST") {
      mg_send_http_error(connection, 405, "%s", "Only POST is served here.\n");
      return 405;
    }

    control_.choose_source();
    send_response(connection, 202, "application/json", "no-store", control_status_json(), true);
    return 202;
  }

  if (path == "/control/pause" || path == "/control/resume") {
    if (method != "POST") {
      mg_send_http_error(connection, 405, "%s", "Only POST is served here.\n");
      return 405;
    }

    set_paused(path == "/control/pause");
    send_response(connection, 200, "application/json", "no-store", control_status_json(), true);
    return 200;
  }

  send_response(connection, 404, "text/plain; charset=utf-8", "no-store", "Not found.\n",
                method != "HEAD");
  return 404;
}

void WebServer::set_paused(bool paused) {
  if (paused) {
    host_.set_paused(true);
  }

  signaling::Effects effects;
  {
    const std::lock_guard lock(room_mutex_);
    effects = room_.set_stream_state(!paused);
  }
  carry_out(effects);

  if (!paused) {
    host_.set_paused(false);
  }
}

std::string WebServer::control_status_json() {
  std::size_t viewers = 0;
  std::size_t max_viewers = 0;
  bool sharing = true;
  {
    const std::lock_guard lock(room_mutex_);
    viewers = room_.viewer_count();
    max_viewers = room_.max_viewers();
    sharing = room_.sharing();
  }

  const SourceStatus source = control_.source_status();
  const nlohmann::json body = {
      {"error", source.error.empty() ? nlohmann::json(nullptr) : nlohmann::json(source.error)},
      {"maxViewers", max_viewers},
      {"source", source.description},
      {"state", sharing ? "sharing" : "paused"},
      {"switching", source.switching},
      {"viewers", viewers},
  };

  return body.dump();
}

void WebServer::on_ready(mg_connection* connection, void* self) {
  auto* server = static_cast<WebServer*>(self);
  const ConnectionId id = server->next_id_++;
  mg_set_user_connection_data(connection, reinterpret_cast<void*>(static_cast<std::uintptr_t>(id)));

  const std::lock_guard lock(server->sockets_mutex_);
  server->sockets_[id] = connection;
}

int WebServer::on_data(mg_connection* connection, int bits, char* data, std::size_t size,
                       void* self) {
  auto* server = static_cast<WebServer*>(self);
  const int opcode = bits & kOpcode;

  if (opcode == MG_WEBSOCKET_OPCODE_CONNECTION_CLOSE) {
    return 0;
  }

  if (opcode != MG_WEBSOCKET_OPCODE_TEXT && opcode != MG_WEBSOCKET_OPCODE_CONTINUATION) {
    return 1;
  }

  const ConnectionId id = id_of(connection);
  std::string message;
  {
    const std::lock_guard lock(server->sockets_mutex_);
    auto& partial = server->partial_[id];
    partial.append(data, size);

    if (partial.size() > kMaxFragments) {
      server->partial_.erase(id);
      return 0;
    }

    if ((bits & kFin) == 0) {
      return 1;
    }

    message = std::move(partial);
    server->partial_.erase(id);
  }

  server->receive(id, message);
  return 1;
}

void WebServer::on_close(const mg_connection* connection, void* self) {
  auto* server = static_cast<WebServer*>(self);
  const ConnectionId id = id_of(connection);
  {
    const std::lock_guard lock(server->sockets_mutex_);
    server->sockets_.erase(id);
    server->partial_.erase(id);
  }

  signaling::Effects effects;
  {
    const std::lock_guard lock(server->room_mutex_);
    effects = server->room_.closed(id);
  }
  server->carry_out(effects);
}

void WebServer::receive(ConnectionId from, const std::string& raw) {
  signaling::Effects effects;
  {
    const std::lock_guard lock(room_mutex_);
    effects = room_.receive(from, raw);
  }
  carry_out(effects);
}

// Frames go out before the host hears anything, so a viewer always has `room-joined`
// before the host's offer arrives.
void WebServer::carry_out(const signaling::Effects& effects) {
  {
    const std::lock_guard lock(sockets_mutex_);

    for (const auto& [to, frame] : effects.frames) {
      if (const auto it = sockets_.find(to); it != sockets_.end()) {
        mg_websocket_write(it->second, MG_WEBSOCKET_OPCODE_TEXT, frame.data(), frame.size());
      }
    }

    for (const auto to : effects.closes) {
      if (const auto it = sockets_.find(to); it != sockets_.end()) {
        mg_websocket_write(it->second, MG_WEBSOCKET_OPCODE_CONNECTION_CLOSE, nullptr, 0);
        sockets_.erase(it);
      }
    }
  }

  for (const auto& message : effects.to_host) {
    host_.handle(message);
  }
}

}  // namespace stream_lan::server
