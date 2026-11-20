#pragma once

#include <chrono>
#include <cstddef>
#include <functional>
#include <memory>
#include <span>
#include <string_view>

// The one seam between the portable host and the OS: Windows and Linux each compile
// their own definition, so no #ifdef leaks into the rest of the code.
namespace stream_lan::platform {

std::string_view name();

enum class PixelFormat { Bgrx, Bgra, Rgbx, Rgba };

struct RawFrame {
  const std::byte* data;
  int width;
  int height;
  int stride;
  PixelFormat format;
  std::chrono::steady_clock::time_point captured;
};

// Called on the capture thread; the frame memory is only valid during the call.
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

// Throws std::runtime_error with a reason a person can act on.
std::unique_ptr<Capture> capture_screen(int fps, OnFrame on_frame);
std::unique_ptr<Capture> capture_system_audio(OnAudio on_audio);

// An FFmpeg encoder name and, when it reads GPU surfaces, the FFmpeg device type.
struct EncoderChoice {
  const char* encoder;
  const char* device;
};

// Hardware H.264 encoders worth trying on this OS, best first.
std::span<const EncoderChoice> h264_encoders();

}  // namespace stream_lan::platform
