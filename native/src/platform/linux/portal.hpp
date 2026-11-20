#pragma once

#include <cstdint>
#include <memory>
#include <string>

struct sd_bus;

namespace stream_lan::platform::portal {

// One ScreenCast session with the XDG desktop portal. It lives as long as this object,
// because the portal ends the stream when the D-Bus connection closes.
class Session {
 public:
  // Asks for one monitor or window and blocks until the person picks one. The portal
  // returns a restore token, saved so the next run skips the picker (persist_mode 2).
  static std::unique_ptr<Session> open();

  ~Session();
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;

  // A PipeWire connection fd that can only see the picked stream; the caller owns it.
  int take_pipewire_fd();
  std::uint32_t node_id() const { return node_id_; }

 private:
  Session() = default;

  sd_bus* bus_ = nullptr;
  std::string handle_;
  int pipewire_fd_ = -1;
  std::uint32_t node_id_ = 0;
};

}  // namespace stream_lan::platform::portal
