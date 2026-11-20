#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <string_view>

struct AVBufferRef;
struct AVFrame;

// The one seam between the portable host and the OS: Windows and Linux each compile
// their own definition, so no #ifdef leaks into the rest of the code.
namespace stream_lan::platform {

std::string_view name();

enum class PixelFormat { Bgrx, Bgra, Rgbx, Rgba };

// A Linux DMA-BUF: one buffer object, up to four planes (a compressed layout adds some).
struct DmaBuf {
  struct Plane {
    std::uint32_t offset;
    std::uint32_t pitch;
  };

  int fd;
  std::uint32_t drm_format;
  std::uint64_t modifier;
  std::array<Plane, 4> planes;
  int plane_count;
};

struct RawFrame {
  // CPU pixels, or null when the frame lives on the GPU (`dmabuf` or `texture`).
  const std::byte* data;
  int width;
  int height;
  int stride;
  PixelFormat format;
  std::chrono::steady_clock::time_point captured;
  std::optional<DmaBuf> dmabuf = std::nullopt;
  // Windows: an ID3D11Texture2D on `device`, an FFmpeg D3D11VA device the encoder must share.
  void* texture = nullptr;
  AVBufferRef* device = nullptr;
  // False when the compositor reported no damage since the last frame.
  bool changed = true;
};

// Called on the capture thread; the frame, and any GPU buffer, is only valid during the call.
using OnFrame = std::function<void(const RawFrame&)>;
// Interleaved stereo float samples at 48 kHz, valid only during the call.
using OnAudio = std::function<void(std::span<const float>)>;

// Capture runs until the returned object is destroyed.
class Capture {
 public:
  Capture() = default;
  virtual ~Capture() = default;
  Capture(const Capture&) = delete;
  Capture& operator=(const Capture&) = delete;
};

// All of these throw std::runtime_error with a reason a person can act on. `gpu_frames`
// asks for frames that stay in GPU memory, for an encoder that can import them.
std::unique_ptr<Capture> capture_screen(int fps, bool gpu_frames, OnFrame on_frame);
// Reads the display without the desktop's picker: KMS on Linux (needs CAP_SYS_ADMIN),
// the same Desktop Duplication as `capture_screen` on Windows.
std::unique_ptr<Capture> capture_screen_direct(int fps, bool gpu_frames, OnFrame on_frame);
std::unique_ptr<Capture> capture_system_audio(OnAudio on_audio);
// A generated picture delivered the way real GPU capture delivers it, to test that path.
std::unique_ptr<Capture> capture_gpu_test_pattern(int width, int height, int fps,
                                                  OnFrame on_frame);

// An FFmpeg encoder name and, when it reads GPU surfaces, the FFmpeg device type.
struct EncoderChoice {
  const char* encoder;
  const char* device;
};

// Hardware H.264 encoders worth trying on this OS, best first.
std::span<const EncoderChoice> h264_encoders();

// Copies a GPU frame into one of the encoder's NV12 surfaces, converting on the GPU.
class FrameImporter {
 public:
  FrameImporter() = default;
  virtual ~FrameImporter() = default;
  FrameImporter(const FrameImporter&) = delete;
  FrameImporter& operator=(const FrameImporter&) = delete;

  virtual void import(const RawFrame& frame, AVFrame* surface) = 0;
};

// Lets the OS adjust the encoder's GPU surface pool before FFmpeg allocates it.
void prepare_surfaces(AVBufferRef* frames);

// `device` is the encoder's FFmpeg device; empty when this OS cannot import onto it.
std::unique_ptr<FrameImporter> frame_importer(AVBufferRef* device, int width, int height);

// Moves the calling capture or encode thread ahead of ordinary work, best effort.
void raise_thread_priority();

}  // namespace stream_lan::platform
