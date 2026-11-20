#include "host.hpp"

#include <openssl/rand.h>

#include <array>
#include <chrono>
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

using std::chrono::duration;
using std::chrono::steady_clock;

// libdatachannel's samples: 30 video frames and 50 Opus packets (20 ms) per second.
constexpr double kVideoInterval = 1.0 / 30.0;
constexpr double kAudioInterval = 0.020;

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

template <typename Send>
void pace(const std::stop_token& stop, double interval, Send send_next) {
  const auto start = steady_clock::now();

  for (std::uint64_t tick = 0; !stop.stop_requested(); ++tick) {
    const duration<double> at{interval * static_cast<double>(tick)};
    send_next(tick, at);
    std::this_thread::sleep_until(start + std::chrono::duration_cast<steady_clock::duration>(
                                              duration<double>{interval * static_cast<double>(tick + 1)}));
  }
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

  {
    std::jthread video([this](const std::stop_token& token) { video_loop(token); });
    std::jthread audio([this](const std::stop_token& token) { audio_loop(token); });

    while (stop == 0 && !closed_) {
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
  }

  close_all();
  socket_->close();

  return stop != 0 && !failed_ ? 0 : 1;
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
          std::shared_ptr<webrtc::ViewerLink> link;
          {
            const std::lock_guard lock(mutex_);
            const auto it = viewers_.find(value.from);
            link = it != viewers_.end() ? it->second : nullptr;
          }
          if (link) {
            link->receive(value.data);
          }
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

void Host::open_viewer(const std::string& peer_id) {
  // ponytail: the samples carry a keyframe every 250 frames and cannot make one on demand,
  // so the first picture takes up to ~8 s; a real encoder answers the viewer's PLI instead.
  std::cout << "viewer joined: " << peer_id << " (first picture within ~8 s)\n";
  auto link = std::make_shared<webrtc::ViewerLink>([this, peer_id](const auto& data) {
    send(signaling::signal(peer_id, data));
  });

  // A viewer the server lists again (after a host resume) starts over with a new link.
  std::shared_ptr<webrtc::ViewerLink> replaced;
  {
    const std::lock_guard lock(mutex_);
    replaced = std::exchange(viewers_[peer_id], std::move(link));
  }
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

void Host::video_loop(const std::stop_token& stop) {
  media::Bytes parameter_sets;

  pace(stop, kVideoInterval, [&](std::uint64_t tick, duration<double> at) {
    const auto& frame = options_.video[tick % options_.video.size()];

    if (!frame.parameter_sets.empty()) {
      parameter_sets = frame.parameter_sets;
    }

    for (const auto& link : viewers()) {
      link->send_video(frame, parameter_sets, at);
    }
  });
}

void Host::audio_loop(const std::stop_token& stop) {
  pace(stop, kAudioInterval, [&](std::uint64_t tick, duration<double> at) {
    const auto& packet = options_.audio[tick % options_.audio.size()];

    for (const auto& link : viewers()) {
      link->send_audio(packet, at);
    }
  });
}

}  // namespace stream_lan
