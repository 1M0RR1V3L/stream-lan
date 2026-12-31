#pragma once

#include <pipewire/pipewire.h>

#include <stdexcept>

namespace stream_lan::platform {

// One PipeWire thread loop with its context, core and a single stream. Teardown stops the
// loop first, so no stream callback can run while the rest is destroyed.
class PipeWireStream {
 public:
  explicit PipeWireStream(const char* name) {
    pw_init(nullptr, nullptr);
    loop_ = pw_thread_loop_new(name, nullptr);
    context_ =
        loop_ != nullptr ? pw_context_new(pw_thread_loop_get_loop(loop_), nullptr, 0) : nullptr;

    if (context_ == nullptr || pw_thread_loop_start(loop_) < 0) {
      throw std::runtime_error("PipeWire is not available");
    }
  }

  ~PipeWireStream() {
    pw_thread_loop_stop(loop_);

    if (stream_ != nullptr) {
      pw_stream_destroy(stream_);
    }

    if (core_ != nullptr) {
      pw_core_disconnect(core_);
    }

    if (context_ != nullptr) {
      pw_context_destroy(context_);
    }

    if (loop_ != nullptr) {
      pw_thread_loop_destroy(loop_);
    }
  }

  PipeWireStream(const PipeWireStream&) = delete;
  PipeWireStream& operator=(const PipeWireStream&) = delete;

  // `fd` from the portal limits the connection to the picked stream; -1 is the user's daemon.
  // Call with the loop locked.
  void connect(int fd) {
    core_ = fd >= 0 ? pw_context_connect_fd(context_, fd, nullptr, 0)
                    : pw_context_connect(context_, nullptr, 0);

    if (core_ == nullptr) {
      throw std::runtime_error("could not connect to PipeWire");
    }
  }

  void lock() { pw_thread_loop_lock(loop_); }
  void unlock() { pw_thread_loop_unlock(loop_); }

  pw_core* core() const { return core_; }
  pw_stream* stream() const { return stream_; }
  void set_stream(pw_stream* stream) { stream_ = stream; }
  spa_hook& listener() { return listener_; }

 private:
  pw_thread_loop* loop_ = nullptr;
  pw_context* context_ = nullptr;
  pw_core* core_ = nullptr;
  pw_stream* stream_ = nullptr;
  spa_hook listener_{};
};

}  // namespace stream_lan::platform
