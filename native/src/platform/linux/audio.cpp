#include <array>
#include <cstdint>
#include <iostream>

#include "platform/linux/pipewire.hpp"
#include "platform/linux/spa_params.h"
#include "platform/platform.hpp"

namespace stream_lan::platform {

namespace {

constexpr std::size_t kPodBuffer = 1024;
constexpr std::uint32_t kStereo = 2;

pw_stream_flags capture_flags() {
  return static_cast<pw_stream_flags>(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS);
}

class AudioCapture final : public Capture {
 public:
  explicit AudioCapture(OnAudio on_audio)
      : on_audio_(std::move(on_audio)), pipewire_("stream-lan-audio") {
    static const pw_stream_events events = [] {
      pw_stream_events value{};
      value.version = PW_VERSION_STREAM_EVENTS;
      value.process = on_process;
      return value;
    }();

    pipewire_.lock();

    try {
      pipewire_.connect(-1);
      // Capturing a sink records its monitor: everything the system plays, not the mic.
      // 480/48000 asks for 10 ms buffers, matching the Opus frame.
      pipewire_.set_stream(pw_stream_new(
          pipewire_.core(), "stream-lan-audio",
          pw_properties_new(PW_KEY_MEDIA_TYPE, "Audio", PW_KEY_MEDIA_CATEGORY, "Capture",
                            PW_KEY_MEDIA_ROLE, "Music", PW_KEY_STREAM_CAPTURE_SINK, "true",
                            PW_KEY_NODE_LATENCY, "480/48000", nullptr)));
      pw_stream_add_listener(pipewire_.stream(), &pipewire_.listener(), &events, this);

      std::array<std::uint8_t, kPodBuffer> buffer{};
      spa_pod_builder builder{};
      spa_pod_builder_init(&builder, buffer.data(), buffer.size());
      const spa_pod* params[] = {stream_lan_audio_format(&builder)};

      if (pw_stream_connect(pipewire_.stream(), PW_DIRECTION_INPUT, PW_ID_ANY, capture_flags(),
                            params, 1) < 0) {
        throw std::runtime_error("could not open the system audio stream");
      }
    } catch (...) {
      pipewire_.unlock();
      throw;
    }

    pipewire_.unlock();
  }

 private:
  static void on_process(void* data) {
    auto* self = static_cast<AudioCapture*>(data);
    pw_buffer* buffer = pw_stream_dequeue_buffer(self->pipewire_.stream());

    if (buffer == nullptr) {
      return;
    }

    const spa_data& plane = buffer->buffer->datas[0];

    if (plane.data != nullptr && plane.chunk->size > 0) {
      const auto* samples = reinterpret_cast<const float*>(static_cast<const std::byte*>(plane.data) +
                                                           plane.chunk->offset);
      const std::size_t count = plane.chunk->size / sizeof(float) / kStereo * kStereo;

      try {
        self->on_audio_({samples, count});
      } catch (const std::exception& error) {
        std::cerr << "audio dropped: " << error.what() << '\n';
      }
    }

    pw_stream_queue_buffer(self->pipewire_.stream(), buffer);
  }

  OnAudio on_audio_;
  PipeWireStream pipewire_;
};

}  // namespace

std::unique_ptr<Capture> capture_system_audio(OnAudio on_audio) {
  return std::make_unique<AudioCapture>(std::move(on_audio));
}

}  // namespace stream_lan::platform
