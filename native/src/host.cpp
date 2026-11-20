#include "host.hpp"

#include <openssl/rand.h>

#include <array>
#include <iostream>
#include <rtc/rtc.hpp>
#include <stdexcept>
#include <string_view>
#include <thread>
#include <type_traits>
#include <utility>
#include <variant>

namespace stream_lan {

namespace {

// The clientId is the session credential (protocol.ts), so it comes from a CSPRNG, in
// the same `cli_` + 21 URL-safe characters shape as nanoid.
std::string new_client_id() {
  constexpr std::string_view alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  std::array<unsigned char, 21> random{};

  if (RAND_bytes(random.data(), static_cast<int>(random.size())) != 1) {
    throw std::runtime_error("no secure random source for the client id");
  }

  std::string id = "cli_";

  // 64 symbols divide 256 evenly, so masking keeps every symbol equally likely.
  for (const auto byte : random) {
    id += alphabet[byte & 0x3FU];
  }

  return id;
}

std::string formatted(const std::string& code) {
  return code.size() == 8 ? code.substr(0, 4) + "-" + code.substr(4) : code;
}

}  // namespace

Host::Host(HostOptions options) : options_(std::move(options)) {}

Host::~Host() { close_all(); }

int Host::run(const volatile std::sig_atomic_t& stop) {
  socket_ = std::make_shared<rtc::WebSocket>();

  socket_->onOpen([this] { send(signaling::hello(new_client_id(), options_.profile)); });
  socket_->onMessage([this](rtc::message_variant message) {
    if (const auto* text = std::get_if<std::string>(&message)) {
      on_message(*text);
    }
  });
  socket_->onError([this](const std::string& error) {
    std::cerr << "signaling error: " << error << '\n';
    failed_ = true;
  });
  socket_->onClosed([this] { closed_ = true; });

  std::cout << "connecting to " << options_.server_url << '\n';
  socket_->open(options_.server_url);

  while (stop == 0 && !closed_) {
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }

  close_all();
  socket_->close();

  return stop != 0 && !failed_ ? 0 : 1;
}

bool Host::has_viewers() {
  const std::lock_guard lock(mutex_);

  return !viewers_.empty();
}

void Host::broadcast_video(const media::VideoFrame& frame, std::chrono::duration<double> at) {
  for (const auto& link : viewers()) {
    link->send_video(frame, at);
  }
}

void Host::broadcast_audio(const media::Bytes& packet, std::chrono::duration<double> at) {
  for (const auto& link : viewers()) {
    link->send_audio(packet, at);
  }
}

void Host::on_message(const std::string& raw) {
  if (const auto message = signaling::parse_server_message(raw)) {
    handle(*message);
  }
}

void Host::handle(const signaling::ServerMessage& message) {
  std::visit(
      [this](const auto& value) {
        using T = std::decay_t<decltype(value)>;

        if constexpr (std::is_same_v<T, signaling::Welcome>) {
          send(signaling::create_room());
        } else if constexpr (std::is_same_v<T, signaling::RoomCreated>) {
          std::cout << "room ready, invite code: " << formatted(value.invite_code)
                    << "\nviewers open /r/" << value.invite_code << " on the web app\n";
        } else if constexpr (std::is_same_v<T, signaling::RoomJoined>) {
          send(signaling::stream_state(true));
          for (const auto& peer_id : value.viewer_ids) {
            open_viewer(peer_id);
          }
        } else if constexpr (std::is_same_v<T, signaling::PeerJoined>) {
          open_viewer(value.peer_id);
        } else if constexpr (std::is_same_v<T, signaling::PeerLeft>) {
          close_viewer(value.peer_id);
        } else if constexpr (std::is_same_v<T, signaling::Signal>) {
          relay(value);
        } else if constexpr (std::is_same_v<T, signaling::Error>) {
          std::cerr << "server error " << value.code << ": " << value.message << '\n';
        } else if constexpr (std::is_same_v<T, signaling::RoomClosed>) {
          std::cerr << "room closed: " << value.reason << '\n';
          failed_ = true;
          closed_ = true;
        }
      },
      message);
}

void Host::relay(const signaling::Signal& signal) {
  std::shared_ptr<webrtc::ViewerLink> link;
  {
    const std::lock_guard lock(mutex_);
    const auto it = viewers_.find(signal.from);
    link = it != viewers_.end() ? it->second : nullptr;
  }

  if (link) {
    link->receive(signal.data);
  }
}

void Host::open_viewer(const std::string& peer_id) {
  std::cout << "viewer joined: " << peer_id << '\n';
  auto link = std::make_shared<webrtc::ViewerLink>(
      [this, peer_id](const auto& data) { send(signaling::signal(peer_id, data)); },
      [this] { keyframe_requested_ = true; });

  // A viewer the server lists again (after a host resume) starts over with a new link.
  std::shared_ptr<webrtc::ViewerLink> replaced;
  {
    const std::lock_guard lock(mutex_);
    replaced = std::exchange(viewers_[peer_id], std::move(link));
  }
  // The new viewer's decoder needs an IDR before anything else shows.
  keyframe_requested_ = true;
}

void Host::close_viewer(const std::string& peer_id) {
  std::cout << "viewer left: " << peer_id << '\n';
  std::shared_ptr<webrtc::ViewerLink> link;
  {
    const std::lock_guard lock(mutex_);
    if (const auto it = viewers_.find(peer_id); it != viewers_.end()) {
      link = std::move(it->second);
      viewers_.erase(it);
    }
  }
  // `link` closes its connection here, outside the lock, since closing fires callbacks.
}

void Host::close_all() {
  std::map<std::string, std::shared_ptr<webrtc::ViewerLink>> closing;
  {
    const std::lock_guard lock(mutex_);
    closing.swap(viewers_);
  }
}

std::vector<std::shared_ptr<webrtc::ViewerLink>> Host::viewers() {
  const std::lock_guard lock(mutex_);
  std::vector<std::shared_ptr<webrtc::ViewerLink>> links;
  links.reserve(viewers_.size());

  for (const auto& [peer_id, link] : viewers_) {
    links.push_back(link);
  }

  return links;
}

void Host::send(const std::string& frame) {
  if (socket_ && socket_->isOpen()) {
    socket_->send(frame);
  }
}

}  // namespace stream_lan
