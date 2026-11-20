#include "host.hpp"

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

std::string formatted(const std::string& code) {
  return code.size() == 8 ? code.substr(0, 4) + "-" + code.substr(4) : code;
}

}  // namespace

Host::~Host() { close_all(); }

void Host::attach(Send send) {
  const std::lock_guard lock(send_mutex_);
  send_ = std::move(send);
}

bool Host::has_viewers() {
  const std::lock_guard lock(mutex_);

  return !viewers_.empty();
}

void Host::set_paused(bool paused) {
  paused_ = paused;

  if (!paused) {
    request_keyframe();
  }
}

void Host::broadcast_video(const media::VideoFrame& frame, std::chrono::duration<double> at) {
  if (paused_) {
    return;
  }

  for (const auto& link : viewers()) {
    link->send_video(frame, at);
  }
}

void Host::broadcast_audio(const media::Bytes& packet, std::chrono::duration<double> at) {
  if (paused_) {
    return;
  }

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
          room_closed_ = true;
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
  // Held during the call, so `attach` cannot pull the target away mid-send.
  const std::lock_guard lock(send_mutex_);

  if (send_) {
    send_(frame);
  }
}

}  // namespace stream_lan
