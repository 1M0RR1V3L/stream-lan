extern "C" {
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
}

#include <windows.h>

#include <d3d11_4.h>
#include <dxgi1_2.h>

#include <algorithm>
#include <chrono>
#include <iostream>
#include <stdexcept>
#include <thread>
#include <utility>

#include "platform/platform.hpp"
#include "platform/windows/com.hpp"

namespace stream_lan::platform {

namespace {

using std::chrono::steady_clock;

constexpr auto kAccessLostRetry = std::chrono::milliseconds(200);

struct Monitor {
  ComPtr<IDXGIAdapter1> adapter;
  ComPtr<IDXGIOutput1> output;
};

// The first monitor of the first GPU that drives one.
Monitor first_monitor() {
  ComPtr<IDXGIFactory1> factory;
  check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)), "DXGI factory");
  ComPtr<IDXGIAdapter1> adapter;

  for (UINT i = 0; factory->EnumAdapters1(i, &adapter) != DXGI_ERROR_NOT_FOUND; ++i) {
    ComPtr<IDXGIOutput> output;

    if (adapter->EnumOutputs(0, &output) == S_OK) {
      Monitor monitor{adapter, nullptr};
      check(output.As(&monitor.output), "DXGI output");

      return monitor;
    }
  }

  throw std::runtime_error("no monitor is attached to any GPU");
}

// Duplication only works on the GPU that owns the monitor, so the device is made there
// and handed to FFmpeg, letting the encoder read the captured textures in place.
AVBufferRef* device_on(IDXGIAdapter1* adapter) {
  ComPtr<ID3D11Device> device;
  const UINT flags =
      static_cast<UINT>(D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT);
  check(D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr, flags, nullptr, 0,
                          D3D11_SDK_VERSION, &device, nullptr, nullptr),
        "D3D11 device");

  // The capture thread and the encoder's keyframe refresh both reach the immediate context.
  if (ComPtr<ID3D11Multithread> multithread; SUCCEEDED(device.As(&multithread))) {
    multithread->SetMultithreadProtected(TRUE);
  }

  AVBufferRef* context = av_hwdevice_ctx_alloc(AV_HWDEVICE_TYPE_D3D11VA);
  auto* hw = static_cast<AVD3D11VADeviceContext*>(
      reinterpret_cast<AVHWDeviceContext*>(context->data)->hwctx);
  // FFmpeg releases the device with the context.
  hw->device = device.Detach();

  if (av_hwdevice_ctx_init(context) < 0) {
    av_buffer_unref(&context);
    throw std::runtime_error("FFmpeg could not adopt the D3D11 device");
  }

  return context;
}

// ponytail: Desktop Duplication leaves the mouse pointer out of the image; drawing
// GetFramePointerShape over the copy (a second video processor stream) adds it back.
class DuplicationCapture final : public Capture {
 public:
  DuplicationCapture(int fps, bool gpu_frames, OnFrame on_frame)
      : gpu_frames_(gpu_frames), on_frame_(std::move(on_frame)) {
    const Monitor monitor = first_monitor();
    output_ = monitor.output;
    device_ = device_on(monitor.adapter.Get());

    try {
      duplicate();
    } catch (...) {
      av_buffer_unref(&device_);
      throw;
    }

    std::cout << "screen: " << width_ << 'x' << height_
              << (gpu_frames_ ? ", D3D11 texture (zero copy)" : ", copied to memory") << '\n';
    thread_ = std::jthread([this, fps](const std::stop_token& stop) { run(stop, fps); });
  }

  ~DuplicationCapture() override {
    thread_.request_stop();
    thread_.join();
    staging_.Reset();
    copy_.Reset();
    duplication_.Reset();
    av_buffer_unref(&device_);
  }

 private:
  AVD3D11VADeviceContext* hw() const {
    return static_cast<AVD3D11VADeviceContext*>(
        reinterpret_cast<AVHWDeviceContext*>(device_->data)->hwctx);
  }

  void duplicate() {
    duplication_.Reset();
    copy_.Reset();
    staging_.Reset();
    check(output_->DuplicateOutput(hw()->device, &duplication_), "Desktop Duplication");
    DXGI_OUTDUPL_DESC desc{};
    duplication_->GetDesc(&desc);
    width_ = static_cast<int>(desc.ModeDesc.Width);
    height_ = static_cast<int>(desc.ModeDesc.Height);
  }

  void run(const std::stop_token& stop, int fps) {
    const auto interval = std::chrono::duration<double>(1.0 / fps);
    const auto start = steady_clock::now();

    for (std::uint64_t tick = 1; !stop.stop_requested(); ++tick) {
      const auto due = start + std::chrono::duration_cast<steady_clock::duration>(
                                   interval * static_cast<double>(tick));

      try {
        collect(due);
        deliver();
      } catch (const std::exception& error) {
        std::cerr << "video frame dropped: " << error.what() << '\n';
        std::this_thread::sleep_until(due);
      }
    }
  }

  // Waits for desktop updates until the frame is due, keeping a copy of the newest, so a
  // monitor faster than the stream never drops the last change before a still screen.
  void collect(steady_clock::time_point due) {
    do {
      const auto left =
          std::chrono::duration_cast<std::chrono::milliseconds>(due - steady_clock::now());
      DXGI_OUTDUPL_FRAME_INFO info{};
      ComPtr<IDXGIResource> resource;
      const HRESULT result = duplication_->AcquireNextFrame(
          static_cast<UINT>(std::max<long long>(0, left.count())), &info, &resource);

      if (result == DXGI_ERROR_WAIT_TIMEOUT) {
        continue;
      }

      // A mode change, the secure desktop or a fullscreen game took the output away.
      if (result == DXGI_ERROR_ACCESS_LOST) {
        std::this_thread::sleep_for(kAccessLostRetry);
        duplicate();
        return;
      }

      check(result, "Desktop Duplication frame");

      // Zero means only the pointer moved, and the pointer is not in the image.
      if (info.LastPresentTime.QuadPart != 0) {
        ComPtr<ID3D11Texture2D> texture;
        check(resource.As(&texture), "Desktop Duplication frame");
        keep(texture.Get());
      }

      duplication_->ReleaseFrame();
    } while (steady_clock::now() < due);
  }

  void keep(ID3D11Texture2D* frame) {
    if (!copy_) {
      D3D11_TEXTURE2D_DESC desc{};
      frame->GetDesc(&desc);
      desc.Usage = D3D11_USAGE_DEFAULT;
      desc.BindFlags = static_cast<UINT>(D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET);
      desc.CPUAccessFlags = 0;
      desc.MiscFlags = 0;
      check(hw()->device->CreateTexture2D(&desc, nullptr, &copy_), "capture texture");
    }

    hw()->device_context->CopyResource(copy_.Get(), frame);
    dirty_ = true;
  }

  void deliver() {
    if (!copy_) {
      return;
    }

    const bool changed = std::exchange(dirty_, false);
    RawFrame frame{.data = nullptr,
                   .width = width_,
                   .height = height_,
                   .stride = 0,
                   .format = PixelFormat::Bgrx,
                   .captured = steady_clock::now(),
                   .texture = copy_.Get(),
                   .device = device_,
                   .changed = changed};

    if (gpu_frames_) {
      on_frame_(frame);
      return;
    }

    deliver_from_memory(frame);
  }

  // For encoders that read memory: the staging texture keeps the last image, so an
  // unchanged frame maps it again without another GPU copy.
  void deliver_from_memory(RawFrame& frame) {
    ID3D11DeviceContext* context = hw()->device_context;

    if (!staging_) {
      D3D11_TEXTURE2D_DESC desc{};
      copy_->GetDesc(&desc);
      desc.Usage = D3D11_USAGE_STAGING;
      desc.BindFlags = 0;
      desc.CPUAccessFlags = static_cast<UINT>(D3D11_CPU_ACCESS_READ);
      check(hw()->device->CreateTexture2D(&desc, nullptr, &staging_), "staging texture");
      frame.changed = true;
    }

    if (frame.changed) {
      context->CopyResource(staging_.Get(), copy_.Get());
    }

    D3D11_MAPPED_SUBRESOURCE mapped{};
    check(context->Map(staging_.Get(), 0, D3D11_MAP_READ, 0, &mapped), "staging texture");
    frame.data = static_cast<const std::byte*>(mapped.pData);
    frame.stride = static_cast<int>(mapped.RowPitch);
    frame.texture = nullptr;
    frame.device = nullptr;

    try {
      on_frame_(frame);
    } catch (...) {
      context->Unmap(staging_.Get(), 0);
      throw;
    }

    context->Unmap(staging_.Get(), 0);
  }

  bool gpu_frames_;
  OnFrame on_frame_;
  ComPtr<IDXGIOutput1> output_;
  AVBufferRef* device_ = nullptr;
  ComPtr<IDXGIOutputDuplication> duplication_;
  ComPtr<ID3D11Texture2D> copy_;
  ComPtr<ID3D11Texture2D> staging_;
  int width_ = 0;
  int height_ = 0;
  bool dirty_ = false;
  std::jthread thread_;
};

}  // namespace

std::unique_ptr<Capture> capture_screen(int fps, bool gpu_frames, OnFrame on_frame) {
  return std::make_unique<DuplicationCapture>(fps, gpu_frames, std::move(on_frame));
}

// Desktop Duplication already needs no picker and no privilege.
std::unique_ptr<Capture> capture_screen_direct(int fps, bool gpu_frames, OnFrame on_frame) {
  return capture_screen(fps, gpu_frames, std::move(on_frame));
}

}  // namespace stream_lan::platform
