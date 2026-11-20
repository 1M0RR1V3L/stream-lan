#include <drm_fourcc.h>
#include <fcntl.h>
#include <unistd.h>
#include <xf86drm.h>
#include <xf86drmMode.h>

#include <cstring>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>

#include "platform/platform.hpp"

namespace stream_lan::platform {

namespace {

constexpr int kMaxCards = 8;

bool is_primary(int card, std::uint32_t plane_id) {
  drmModeObjectProperties* properties =
      drmModeObjectGetProperties(card, plane_id, DRM_MODE_OBJECT_PLANE);
  bool primary = false;

  for (std::uint32_t i = 0; properties != nullptr && i < properties->count_props; ++i) {
    drmModePropertyRes* property = drmModeGetProperty(card, properties->props[i]);
    primary = primary || (property != nullptr && std::strcmp(property->name, "type") == 0 &&
                          properties->prop_values[i] == DRM_PLANE_TYPE_PRIMARY);
    drmModeFreeProperty(property);
  }

  drmModeFreeObjectProperties(properties);

  return primary;
}

// The first lit primary plane: what the first active monitor shows.
std::uint32_t find_plane(int card) {
  drmSetClientCap(card, DRM_CLIENT_CAP_UNIVERSAL_PLANES, 1);
  drmModePlaneRes* planes = drmModeGetPlaneResources(card);
  std::uint32_t found = 0;

  for (std::uint32_t i = 0; planes != nullptr && found == 0 && i < planes->count_planes; ++i) {
    drmModePlane* plane = drmModeGetPlane(card, planes->planes[i]);

    if (plane != nullptr && plane->fb_id != 0 && is_primary(card, plane->plane_id)) {
      found = plane->plane_id;
    }

    drmModeFreePlane(plane);
  }

  drmModeFreePlaneResources(planes);

  return found;
}

// Reads the scanout buffer straight from the kernel: no compositor round trip and no
// picker, which is why the kernel only allows it with CAP_SYS_ADMIN.
class KmsCapture final : public Capture {
 public:
  KmsCapture(int fps, OnFrame on_frame) : on_frame_(std::move(on_frame)) {
    for (int i = 0; i < kMaxCards && plane_ == 0; ++i) {
      const std::string path = "/dev/dri/card" + std::to_string(i);
      const int card = open(path.c_str(), O_RDWR | O_CLOEXEC);

      if (card < 0) {
        continue;
      }

      if (const auto plane = find_plane(card); plane != 0) {
        card_ = card;
        plane_ = plane;
      } else {
        close(card);
      }
    }

    if (plane_ == 0) {
      throw std::runtime_error("no lit display plane found under /dev/dri");
    }

    // Fails here, before streaming, when the binary lacks the capability.
    try {
      grab_frame(true);
    } catch (...) {
      close(card_);
      throw;
    }

    thread_ = std::jthread([this, fps](const std::stop_token& stop) { run(stop, fps); });
  }

  ~KmsCapture() override {
    thread_.request_stop();
    thread_.join();
    close(card_);
  }

 private:
  void run(const std::stop_token& stop, int fps) {
    const auto interval = std::chrono::duration<double>(1.0 / fps);
    const auto start = std::chrono::steady_clock::now();

    for (std::uint64_t tick = 1; !stop.stop_requested(); ++tick) {
      try {
        grab_frame(false);
      } catch (const std::exception& error) {
        std::cerr << "video frame dropped: " << error.what() << '\n';
      }

      std::this_thread::sleep_until(start +
                                    std::chrono::duration_cast<std::chrono::steady_clock::duration>(
                                        interval * static_cast<double>(tick)));
    }
  }

  void grab_frame(bool probe) {
    // The compositor flips between buffers, so the plane's framebuffer changes every frame.
    drmModePlane* plane = drmModeGetPlane(card_, plane_);
    drmModeFB2* fb = plane != nullptr ? drmModeGetFB2(card_, plane->fb_id) : nullptr;
    drmModeFreePlane(plane);

    if (fb == nullptr || fb->handles[0] == 0) {
      drmModeFreeFB2(fb);
      throw std::runtime_error(
          "KMS capture needs CAP_SYS_ADMIN: sudo setcap cap_sys_admin+p on the binary");
    }

    int fd = -1;
    const int exported = drmPrimeHandleToFD(card_, fb->handles[0], DRM_CLOEXEC, &fd);
    // Closes the exported buffer however this frame ends, a throwing encoder included.
    const std::unique_ptr<int, void (*)(int*)> owned(&fd, [](int* value) {
      if (*value >= 0) {
        close(*value);
      }
    });
    DmaBuf dmabuf{fd,
                  fb->pixel_format,
                  (fb->flags & DRM_MODE_FB_MODIFIERS) != 0 ? fb->modifier : DRM_FORMAT_MOD_INVALID,
                  {},
                  0};

    for (int i = 0; i < 4 && fb->handles[i] != 0; ++i) {
      dmabuf.planes[static_cast<std::size_t>(i)] = {fb->offsets[i], fb->pitches[i]};
      dmabuf.plane_count = i + 1;
    }

    const RawFrame frame{nullptr,
                         static_cast<int>(fb->width),
                         static_cast<int>(fb->height),
                         static_cast<int>(fb->pitches[0]),
                         PixelFormat::Bgrx,
                         std::chrono::steady_clock::now(),
                         dmabuf};

    // GEM handles from GetFB2 belong to this process and leak unless closed.
    for (int i = 0; i < 4 && fb->handles[i] != 0; ++i) {
      if (i == 0 || fb->handles[i] != fb->handles[0]) {
        drmCloseBufferHandle(card_, fb->handles[i]);
      }
    }

    drmModeFreeFB2(fb);

    if (exported != 0) {
      throw std::runtime_error("could not export the display buffer");
    }

    if (!probe) {
      on_frame_(frame);
    }
  }

  OnFrame on_frame_;
  int card_ = -1;
  std::uint32_t plane_ = 0;
  std::jthread thread_;
};

}  // namespace

std::unique_ptr<Capture> capture_screen_direct(int fps, bool gpu_frames, OnFrame on_frame) {
  if (!gpu_frames) {
    throw std::runtime_error("KMS capture hands over GPU buffers, which this encoder cannot read");
  }

  return std::make_unique<KmsCapture>(fps, std::move(on_frame));
}

}  // namespace stream_lan::platform
