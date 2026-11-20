#include <drm_fourcc.h>
#include <spa/param/video/raw.h>

#include <array>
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
constexpr std::size_t kPodBuffer = 2048;

struct Format {
  PixelFormat pixels;
  std::uint32_t drm;
};

std::optional<Format> format_of(std::uint32_t spa_format) {
  switch (spa_format) {
    case SPA_VIDEO_FORMAT_BGRx:
      return Format{PixelFormat::Bgrx, DRM_FORMAT_XRGB8888};
    case SPA_VIDEO_FORMAT_BGRA:
      return Format{PixelFormat::Bgra, DRM_FORMAT_ARGB8888};
    case SPA_VIDEO_FORMAT_RGBx:
      return Format{PixelFormat::Rgbx, DRM_FORMAT_XBGR8888};
    case SPA_VIDEO_FORMAT_RGBA:
      return Format{PixelFormat::Rgba, DRM_FORMAT_ABGR8888};
    default:
      return std::nullopt;
  }
}

pw_stream_flags capture_flags() {
  return static_cast<pw_stream_flags>(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS);
}

class ScreenCapture final : public Capture {
 public:
  ScreenCapture(int fps, bool gpu_frames, OnFrame on_frame)
      : session_(portal::Session::open()),
        on_frame_(std::move(on_frame)),
        pipewire_("stream-lan-screen") {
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
      pipewire_.set_stream(
          pw_stream_new(pipewire_.core(), "stream-lan-screen",
                        pw_properties_new(PW_KEY_MEDIA_TYPE, "Video", PW_KEY_MEDIA_CATEGORY,
                                          "Capture", PW_KEY_MEDIA_ROLE, "Screen", nullptr)));
      pw_stream_add_listener(pipewire_.stream(), &pipewire_.listener(), &events, this);

      std::array<std::uint8_t, kPodBuffer> buffer{};
      spa_pod_builder builder{};
      spa_pod_builder_init(&builder, buffer.data(), buffer.size());
      const auto rate = static_cast<std::uint32_t>(fps);
      // ponytail: only LINEAR is offered, which every GPU can import but makes the
      // compositor blit once; querying EGL for tiled modifiers would skip that blit.
      std::array<const spa_pod*, 3> params{};
      std::uint32_t count = 0;

      if (gpu_frames) {
        params[count++] = stream_lan_video_format_dmabuf(&builder, rate, SPA_VIDEO_FORMAT_BGRx,
                                                         DRM_FORMAT_MOD_LINEAR);
        params[count++] = stream_lan_video_format_dmabuf(&builder, rate, SPA_VIDEO_FORMAT_BGRA,
                                                         DRM_FORMAT_MOD_LINEAR);
      }

      // Shared memory stays last, as the fallback when the compositor cannot export.
      params[count++] = stream_lan_video_format(&builder, rate);

      if (pw_stream_connect(pipewire_.stream(), PW_DIRECTION_INPUT, session_->node_id(),
                            capture_flags(), params.data(), count) < 0) {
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
    std::uint64_t modifier = 0;
    int has_modifier = 0;

    if (stream_lan_parse_video(param, &format, &width, &height, &modifier, &has_modifier) != 0) {
      return;
    }

    self->format_ = format_of(format);
    self->width_ = static_cast<int>(width);
    self->height_ = static_cast<int>(height);
    self->dmabuf_ = has_modifier != 0;
    self->modifier_ = modifier;
    std::cout << "screen: " << width << 'x' << height << ", "
              << (self->dmabuf_ ? "DMA-BUF (zero copy)" : "shared memory") << '\n';

    std::array<std::uint8_t, kPodBuffer> buffer{};
    spa_pod_builder builder{};
    spa_pod_builder_init(&builder, buffer.data(), buffer.size());
    std::array<const spa_pod*, 2> params{stream_lan_video_buffers(&builder, self->dmabuf_ ? 1 : 0),
                                         stream_lan_video_damage(&builder)};
    pw_stream_update_params(self->pipewire_.stream(), params.data(), params.size());
  }

  static void on_process(void* data) {
    auto* self = static_cast<ScreenCapture*>(data);
    pw_buffer* buffer = pw_stream_dequeue_buffer(self->pipewire_.stream());

    if (buffer == nullptr) {
      return;
    }

    try {
      self->deliver(*buffer->buffer);
    } catch (const std::exception& error) {
      // An exception must not unwind through PipeWire's C stack.
      std::cerr << "video frame dropped: " << error.what() << '\n';
    }

    pw_stream_queue_buffer(self->pipewire_.stream(), buffer);
  }

  void deliver(spa_buffer& buffer) {
    const spa_data& plane = buffer.datas[0];

    if (!format_ || (plane.chunk->flags & SPA_CHUNK_FLAG_CORRUPTED) != 0) {
      return;
    }

    RawFrame frame{nullptr, width_, height_, 0, format_->pixels, std::chrono::steady_clock::now()};
    const int damage = stream_lan_frame_changed(&buffer);
    damage_listed_ = damage_listed_ || damage == 1;
    // Some compositors attach the damage meta but never fill it, so an empty list means
    // "unchanged" only once this one has listed damage before.
    frame.changed = damage != 0 || !damage_listed_;

    if (plane.type == SPA_DATA_DmaBuf) {
      frame.dmabuf = dmabuf_of(buffer);
      frame.stride = static_cast<int>(plane.chunk->stride);
    } else if (plane.data != nullptr && plane.chunk->size > 0) {
      frame.data = static_cast<const std::byte*>(plane.data) + plane.chunk->offset;
      frame.stride = plane.chunk->stride > 0 ? plane.chunk->stride : width_ * kBytesPerPixel;
    } else {
      return;
    }

    on_frame_(frame);
  }

  DmaBuf dmabuf_of(const spa_buffer& buffer) const {
    DmaBuf dmabuf{static_cast<int>(buffer.datas[0].fd), format_->drm, modifier_, {}, 0};
    const auto planes = std::min<std::uint32_t>(buffer.n_datas, dmabuf.planes.size());

    for (std::uint32_t i = 0; i < planes; ++i) {
      const spa_data& plane = buffer.datas[i];

      // FFmpeg imports one buffer object per frame; planes from another fd cannot follow.
      if (static_cast<int>(plane.fd) != dmabuf.fd) {
        throw std::runtime_error("DMA-BUF planes span several buffers");
      }

      dmabuf.planes[i] = {plane.chunk->offset, static_cast<std::uint32_t>(plane.chunk->stride)};
    }

    dmabuf.plane_count = static_cast<int>(planes);

    return dmabuf;
  }

  // Destroyed in reverse: the PipeWire loop stops before the callback state goes away,
  // and the portal session, which ends the stream, closes last.
  std::unique_ptr<portal::Session> session_;
  OnFrame on_frame_;
  std::optional<Format> format_;
  int width_ = 0;
  int height_ = 0;
  bool dmabuf_ = false;
  bool damage_listed_ = false;
  std::uint64_t modifier_ = 0;
  PipeWireStream pipewire_;
};

}  // namespace

std::unique_ptr<Capture> capture_screen(int fps, bool gpu_frames, OnFrame on_frame) {
  return std::make_unique<ScreenCapture>(fps, gpu_frames, std::move(on_frame));
}

}  // namespace stream_lan::platform
