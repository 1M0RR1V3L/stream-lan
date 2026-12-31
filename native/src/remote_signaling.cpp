#include "remote_signaling.hpp"

#include <atomic>
#include <chrono>
#include <iostream>
#include <memory>
#include <rtc/rtc.hpp>
#include <thread>
#include <variant>

#include "random_id.hpp"

namespace stream_lan {

namespace {

// The clientId is the session credential (protocol.ts), shaped like nanoid's.
constexpr std::size_t kIdLength = 21;

}  // namespace

int run_remote(Host& host, const std::string& url, const signaling::Profile& profile,
               const volatile std::sig_atomic_t& stop) {
  auto socket = std::make_shared<rtc::WebSocket>();
  std::atomic<bool> closed{false};
  std::atomic<bool> failed{false};

  host.attach([socket](const std::string& frame) {
    if (socket->isOpen()) {
      socket->send(frame);
    }
  });
  socket->onOpen([socket, &profile] {
    socket->send(signaling::hello(random_id("cli_", kIdAlphabet, kIdLength), profile));
  });
  socket->onMessage([&host](rtc::message_variant message) {
    if (const auto* text = std::get_if<std::string>(&message)) {
      host.on_message(*text);
    }
  });
  socket->onError([&failed](const std::string& error) {
    std::cerr << "signaling error: " << error << '\n';
    failed = true;
  });
  socket->onClosed([&closed] { closed = true; });

  std::cout << "connecting to " << url << '\n';
  socket->open(url);

  while (stop == 0 && !closed && !host.room_closed()) {
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }

  host.close_all();
  host.attach(nullptr);
  socket->resetCallbacks();
  socket->close();

  return stop != 0 && !failed && !host.room_closed() ? 0 : 1;
}

}  // namespace stream_lan
