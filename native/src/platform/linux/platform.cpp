#include <spa/param/video/raw.h>

#include <array>
#include <atomic>
#include <cstdint>
#include <iostream>
#include <optional>

#include "platform/linux/pipewire.hpp"
#include "platform/linux/portal.hpp"
#include "platform/linux/spa_params.h"
#include "platform/platform.hpp"

namespace stream_lan::platform {

namespace {

constexpr int kBytesPerPixel = 4;
constexpr std::size_t kPodBuffer = 1024;
constexpr std::uint32_t kStereo = 2;

std::optional<PixelFormat> pixel_format(std::uint32_t spa_format) {
  switch (spa_format) {
    case SPA_VIDEO_FORMAT_BGRx:
      return PixelFormat::Bgrx;
    case SPA_VIDEO_FORMAT_BGRA:
      return PixelFormat::Bgra;
    case SPA_VIDEO_FORMAT_RGBx:
      return PixelFormat::Rgbx;
    case SPA_VIDEO_FORMAT_RGBA:
      return PixelFormat::Rgba;
    default:
      return std::nullopt;
  }
}

pw_stream_flags capture_flags() {
  return static_cast<pw_stream_flags>(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS);
}

class ScreenCapture final : public Capture {
 public:
  ScreenCapture(int fps, OnFrame on_frame)
      : session_(portal::Session::open()), on_frame_(std::move(on_frame)), pipewire_("stream-lan-screen") {
    static const pw_stream_events events = [] {
      pw_stream_events value{};
      value.version = PW_VERSION_STREAM_EVENTS;
      value.state_changed = on_state;
      value.param_changed = on_param;
      value.process = on_process;
      return value;
    }();

    pipewire_.lock();

    try {
      pipewire_.connect(session_->take_pipewire_fd());
      pipewire_.set_stream(pw_stream_new(
          pipewire_.core(), "stream-lan-screen",
          pw_properties_new(PW_KEY_MEDIA_TYPE, "Video", PW_KEY_MEDIA_CATEGORY, "Capture",
                            PW_KEY_MEDIA_ROLE, "Screen", nullptr)));
      pw_stream_add_listener(pipewire_.stream(), &pipewire_.listener(), &events, this);

      std::array<std::uint8_t, kPodBuffer> buffer{};
      spa_pod_builder builder{};
      spa_pod_builder_init(&builder, buffer.data(), buffer.size());
      const spa_pod* params[] = {stream_lan_video_format(&builder, static_cast<std::uint32_t>(fps))};

      if (pw_stream_connect(pipewire_.stream(), PW_DIRECTION_INPUT, session_->node_id(),
                            capture_flags(), params, 1) < 0) {
        throw std::runtime_error("could not open the screen stream");
      }
    } catch (...) {
      pipewire_.unlock();
      throw;
    }

    pipewire_.unlock();
  }

 private:
  static void on_state(void* data, pw_stream_state /*old*/, pw_stream_state state,
                       const char* error) {
    if (state == PW_STREAM_STATE_ERROR) {
      std::cerr << "screen stream error: " << (error != nullptr ? error : "unknown") << '\n';
    } else if (state == PW_STREAM_STATE_UNCONNECTED) {
      static_cast<ScreenCapture*>(data)->format_.reset();
      std::cerr << "screen share ended\n";
    }
  }

  static void on_param(void* data, std::uint32_t id, const spa_pod* param) {
    auto* self = static_cast<ScreenCapture*>(data);

    if (param == nullptr || id != SPA_PARAM_Format) {
      return;
    }

    std::uint32_t format = 0;
    std::uint32_t width = 0;
    std::uint32_t height = 0;

    if (stream_lan_parse_video(param, &format, &width, &height) != 0) {
      return;
    }

    self->format_ = pixel_format(format);
    self->width_ = static_cast<int>(width);
    self->height_ = static_cast<int>(height);

    std::array<std::uint8_t, kPodBuffer> buffer{};
    spa_pod_builder builder{};
    spa_pod_builder_init(&builder, buffer.data(), buffer.size());
    const spa_pod* params[] = {stream_lan_video_buffers(&builder)};
    pw_stream_update_params(self->pipewire_.stream(), params, 1);
  }

  static void on_process(void* data) {
    auto* self = static_cast<ScreenCapture*>(data);
    pw_buffer* buffer = pw_stream_dequeue_buffer(self->pipewire_.stream());

    if (buffer == nullptr) {
      return;
    }

    const spa_data& plane = buffer->buffer->datas[0];
    const bool usable = self->format_ && plane.data != nullptr && plane.chunk->size > 0 &&
                        (plane.chunk->flags & SPA_CHUNK_FLAG_CORRUPTED) == 0;

    if (usable) {
      const int stride = plane.chunk->stride > 0 ? plane.chunk->stride : self->width_ * kBytesPerPixel;
      const RawFrame frame{static_cast<const std::byte*>(plane.data) + plane.chunk->offset,
                           self->width_,
                           self->height_,
                           stride,
                           *self->format_,
                           std::chrono::steady_clock::now()};

      try {
        self->on_frame_(frame);
      } catch (const std::exception& error) {
        // An exception must not unwind through PipeWire's C stack.
        std::cerr << "video frame dropped: " << error.what() << '\n';
      }
    }

    pw_stream_queue_buffer(self->pipewire_.stream(), buffer);
  }

  // Destroyed in reverse: the PipeWire loop stops before the callback state goes away,
  // and the portal session, which ends the stream, closes last.
  std::unique_ptr<portal::Session> session_;
  OnFrame on_frame_;
  std::optional<PixelFormat> format_;
  int width_ = 0;
  int height_ = 0;
  PipeWireStream pipewire_;
};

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

std::string_view name() { return "linux"; }

std::unique_ptr<Capture> capture_screen(int fps, OnFrame on_frame) {
  return std::make_unique<ScreenCapture>(fps, std::move(on_frame));
}

std::unique_ptr<Capture> capture_system_audio(OnAudio on_audio) {
  return std::make_unique<AudioCapture>(std::move(on_audio));
}

std::span<const EncoderChoice> h264_encoders() {
  // NVENC reads NV12 from memory and fails fast without an NVIDIA GPU; VA-API covers
  // Intel and AMD through GPU surfaces.
  static constexpr std::array choices{
      EncoderChoice{"h264_nvenc", nullptr},
      EncoderChoice{"h264_vaapi", "vaapi"},
  };

  return choices;
}

}  // namespace stream_lan::platform
