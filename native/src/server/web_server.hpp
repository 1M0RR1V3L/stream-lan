#pragma once

#include <atomic>
#include <cstddef>
#include <functional>
#include <map>
#include <mutex>
#include <string>

#include "host.hpp"
#include "signaling/room.hpp"

struct mg_connection;
struct mg_context;
struct mg_request_info;

namespace stream_lan::server {

struct SourceStatus {
  std::string description;
  bool switching = false;
  std::string error;
};

struct ControlCallbacks {
  std::string token;
  std::function<void()> choose_source;
  std::function<SourceStatus()> source_status;
};

// Serves the viewer SPA, the signaling WebSocket (/ws), and the local control panel on
// one port, so viewers need only this process: no Node and no Caddy.
class WebServer {
 public:
  // Throws when the port cannot be opened.
  WebServer(int port, signaling::RoomSetup setup, Host& host, ControlCallbacks control);
  ~WebServer();
  WebServer(const WebServer&) = delete;
  WebServer& operator=(const WebServer&) = delete;

  // A client frame from the in-process host.
  void from_host(const std::string& frame);

 private:
  static int on_request(mg_connection* connection, void* self);
  static int on_control(mg_connection* connection, void* self);
  static void on_ready(mg_connection* connection, void* self);
  static int on_data(mg_connection* connection, int bits, char* data, std::size_t size, void* self);
  static void on_close(const mg_connection* connection, void* self);

  int handle_control(mg_connection* connection, const mg_request_info& request);
  void set_paused(bool paused);
  std::string control_status_json();
  void receive(signaling::ConnectionId from, const std::string& raw);
  void carry_out(const signaling::Effects& effects);

  Host& host_;
  ControlCallbacks control_;
  std::mutex room_mutex_;
  signaling::Room room_;
  // Guards the sockets and every write to them, so a write never meets a closing socket.
  std::mutex sockets_mutex_;
  std::map<signaling::ConnectionId, mg_connection*> sockets_;
  std::map<signaling::ConnectionId, std::string> partial_;
  std::atomic<signaling::ConnectionId> next_id_{1};
  mg_context* context_ = nullptr;
};

}  // namespace stream_lan::server
