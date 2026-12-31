extern "C" {
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_drm.h>
#include <libavutil/hwcontext_vaapi.h>
}

#include <unistd.h>
#include <va/va.h>
#include <va/va_vpp.h>

#include <array>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "media/test_pattern.hpp"
#include "platform/platform.hpp"

namespace stream_lan::platform {

namespace {

constexpr std::uint32_t kOpaqueBlack = 0xFF000000;

void check(int result, const char* what) {
  if (result < 0) {
    throw std::runtime_error(std::string(what) + " failed");
  }
}

void check_va(VAStatus status, const char* what) {
  if (status != VA_STATUS_SUCCESS) {
    throw std::runtime_error(std::string(what) + ": " + vaErrorStr(status));
  }
}

VASurfaceID surface_of(const AVFrame* frame) {
  return static_cast<VASurfaceID>(reinterpret_cast<std::uintptr_t>(frame->data[3]));
}

AVBufferRef* frames_on(AVBufferRef* device, AVPixelFormat sw_format, int width, int height,
                       int pool) {
  AVBufferRef* frames = av_hwframe_ctx_alloc(device);
  auto* context = reinterpret_cast<AVHWFramesContext*>(frames->data);
  context->format = AV_PIX_FMT_VAAPI;
  context->sw_format = sw_format;
  context->width = width;
  context->height = height;
  context->initial_pool_size = pool;

  if (av_hwframe_ctx_init(frames) < 0) {
    av_buffer_unref(&frames);
    throw std::runtime_error("could not create VA-API surfaces");
  }

  return frames;
}

// Imports each DMA-BUF as a VA surface and lets the GPU's video processor convert it
// to NV12 straight into the encoder's surface: the pixels never touch the CPU.
class VaImporter final : public FrameImporter {
 public:
  VaImporter(AVBufferRef* device, int width, int height)
      : display_(static_cast<AVVAAPIDeviceContext*>(
                     reinterpret_cast<AVHWDeviceContext*>(device->data)->hwctx)
                     ->display),
        imports_(frames_on(device, AV_PIX_FMT_BGR0, width, height, 0)) {
    check_va(vaCreateConfig(display_, VAProfileNone, VAEntrypointVideoProc, nullptr, 0, &config_),
             "VA video processor");
    check_va(
        vaCreateContext(display_, config_, width, height, VA_PROGRESSIVE, nullptr, 0, &context_),
        "VA video processor");
  }

  ~VaImporter() override {
    vaDestroyContext(display_, context_);
    vaDestroyConfig(display_, config_);
    av_buffer_unref(&imports_);
  }

  void import(const RawFrame& frame, AVFrame* surface) override {
    if (!frame.dmabuf) {
      throw std::runtime_error("a GPU import needs a DMA-BUF frame");
    }

    const DmaBuf& dmabuf = *frame.dmabuf;
    AVDRMFrameDescriptor descriptor{};
    descriptor.nb_objects = 1;
    descriptor.objects[0].fd = dmabuf.fd;
    descriptor.objects[0].size = static_cast<std::size_t>(lseek(dmabuf.fd, 0, SEEK_END));
    descriptor.objects[0].format_modifier = dmabuf.modifier;
    descriptor.nb_layers = 1;
    descriptor.layers[0].format = dmabuf.drm_format;
    descriptor.layers[0].nb_planes = dmabuf.plane_count;

    for (int i = 0; i < dmabuf.plane_count; ++i) {
      const auto& plane = dmabuf.planes[static_cast<std::size_t>(i)];
      descriptor.layers[0].planes[i] = {0, plane.offset, plane.pitch};
    }

    // av_hwframe_map keeps a reference to its source, so the descriptor rides in a buffer
    // that frees nothing: it lives on this stack until the mapping is dropped below.
    AVFrame* drm = av_frame_alloc();
    drm->format = AV_PIX_FMT_DRM_PRIME;
    drm->width = frame.width;
    drm->height = frame.height;
    drm->buf[0] = av_buffer_create(
        reinterpret_cast<std::uint8_t*>(&descriptor), sizeof(descriptor),
        [](void*, std::uint8_t*) {}, nullptr, 0);
    drm->data[0] = drm->buf[0]->data;

    AVFrame* rgb = av_frame_alloc();
    rgb->format = AV_PIX_FMT_VAAPI;
    rgb->hw_frames_ctx = av_buffer_ref(imports_);
    const int mapped = av_hwframe_map(rgb, drm, AV_HWFRAME_MAP_READ);

    try {
      check(mapped, "DMA-BUF import");
      convert(surface_of(rgb), surface_of(surface));
    } catch (...) {
      av_frame_free(&rgb);
      av_frame_free(&drm);
      throw;
    }

    av_frame_free(&rgb);
    av_frame_free(&drm);
  }

 private:
  void convert(VASurfaceID source, VASurfaceID target) {
    VAProcPipelineParameterBuffer params{};
    params.surface = source;
    params.output_background_color = kOpaqueBlack;
    params.filter_flags = VA_FRAME_PICTURE;
    params.output_color_standard = VAProcColorStandardBT709;
    params.input_color_properties.color_range = VA_SOURCE_RANGE_FULL;
    params.output_color_properties.color_range = VA_SOURCE_RANGE_REDUCED;

    VABufferID buffer = VA_INVALID_ID;
    check_va(vaCreateBuffer(display_, context_, VAProcPipelineParameterBufferType, sizeof(params),
                            1, &params, &buffer),
             "VA conversion");
    VAStatus status = vaBeginPicture(display_, context_, target);

    if (status == VA_STATUS_SUCCESS) {
      status = vaRenderPicture(display_, context_, &buffer, 1);
      const VAStatus ended = vaEndPicture(display_, context_);
      status = status == VA_STATUS_SUCCESS ? ended : status;
    }

    vaDestroyBuffer(display_, buffer);
    check_va(status, "VA conversion");
    // The capture reuses its buffer as soon as this returns, so the GPU must be done reading.
    check_va(vaSyncSurface(display_, target), "VA conversion");
  }

  VADisplay display_;
  AVBufferRef* imports_;
  VAConfigID config_ = VA_INVALID_ID;
  VAContextID context_ = VA_INVALID_ID;
};

// Paints the pattern on the CPU, uploads it to a VA surface and exports that surface as
// a DMA-BUF, so the encoder sees exactly what a portal or KMS capture would hand over.
class GpuTestPattern final : public Capture {
 public:
  GpuTestPattern(int width, int height, int fps, OnFrame on_frame) {
    check(av_hwdevice_ctx_create(&device_, AV_HWDEVICE_TYPE_VAAPI, nullptr, nullptr, 0),
          "VA-API device");
    frames_ = frames_on(device_, AV_PIX_FMT_BGR0, width, height, 2);
    thread_ =
        std::jthread([this, width, height, fps, on_frame = std::move(on_frame)](
                         const std::stop_token& stop) { run(stop, width, height, fps, on_frame); });
  }

  ~GpuTestPattern() override {
    thread_.request_stop();
    thread_.join();
    av_buffer_unref(&frames_);
    av_buffer_unref(&device_);
  }

 private:
  void run(const std::stop_token& stop, int width, int height, int fps, const OnFrame& on_frame) {
    const auto stride = width * 4;
    std::vector<std::byte> pixels(static_cast<std::size_t>(stride) *
                                  static_cast<std::size_t>(height));
    const auto interval = std::chrono::duration<double>(1.0 / fps);
    const auto start = std::chrono::steady_clock::now();

    for (std::uint64_t tick = 0; !stop.stop_requested(); ++tick) {
      try {
        media::paint_test_pattern(pixels, width, height, tick);
        deliver(pixels, width, height, stride, on_frame);
      } catch (const std::exception& error) {
        std::cerr << "video frame dropped: " << error.what() << '\n';
      }

      std::this_thread::sleep_until(start +
                                    std::chrono::duration_cast<std::chrono::steady_clock::duration>(
                                        interval * static_cast<double>(tick + 1)));
    }
  }

  void deliver(std::vector<std::byte>& pixels, int width, int height, int stride,
               const OnFrame& on_frame) {
    AVFrame* cpu = av_frame_alloc();
    AVFrame* gpu = av_frame_alloc();
    AVFrame* drm = av_frame_alloc();
    cpu->format = AV_PIX_FMT_BGR0;
    cpu->width = width;
    cpu->height = height;
    cpu->data[0] = reinterpret_cast<std::uint8_t*>(pixels.data());
    cpu->linesize[0] = stride;
    drm->format = AV_PIX_FMT_DRM_PRIME;

    const bool ready = av_hwframe_get_buffer(frames_, gpu, 0) == 0 &&
                       av_hwframe_transfer_data(gpu, cpu, 0) == 0 &&
                       av_hwframe_map(drm, gpu, AV_HWFRAME_MAP_READ) == 0;

    if (ready) {
      const auto* descriptor = reinterpret_cast<const AVDRMFrameDescriptor*>(drm->data[0]);
      const auto& layer = descriptor->layers[0];
      DmaBuf dmabuf{descriptor->objects[0].fd,
                    layer.format,
                    descriptor->objects[0].format_modifier,
                    {},
                    layer.nb_planes};

      for (int i = 0; i < layer.nb_planes && i < 4; ++i) {
        dmabuf.planes[static_cast<std::size_t>(i)] = {
            static_cast<std::uint32_t>(layer.planes[i].offset),
            static_cast<std::uint32_t>(layer.planes[i].pitch)};
      }

      on_frame({nullptr, width, height, stride, PixelFormat::Bgrx, std::chrono::steady_clock::now(),
                dmabuf});
    }

    cpu->data[0] = nullptr;
    av_frame_free(&drm);
    av_frame_free(&gpu);
    av_frame_free(&cpu);

    if (!ready) {
      throw std::runtime_error("could not export a VA surface as DMA-BUF");
    }
  }

  AVBufferRef* device_ = nullptr;
  AVBufferRef* frames_ = nullptr;
  std::jthread thread_;
};

}  // namespace

std::unique_ptr<FrameImporter> frame_importer(AVBufferRef* device, int width, int height) {
  const auto* context = reinterpret_cast<const AVHWDeviceContext*>(device->data);

  if (context->type != AV_HWDEVICE_TYPE_VAAPI) {
    return nullptr;
  }

  return std::make_unique<VaImporter>(device, width, height);
}

std::unique_ptr<Capture> capture_gpu_test_pattern(int width, int height, int fps,
                                                  OnFrame on_frame) {
  return std::make_unique<GpuTestPattern>(width, height, fps, std::move(on_frame));
}

}  // namespace stream_lan::platform
