#include <array>
#include <stdexcept>

#include "platform/platform.hpp"

namespace stream_lan::platform {

std::string_view name() { return "windows"; }

// ponytail: Windows capture (Windows Graphics Capture) and WASAPI loopback are the next
// layer; until then `--source test` exercises the encoders and the network on Windows.
std::unique_ptr<Capture> capture_screen(int /*fps*/, OnFrame /*on_frame*/) {
  throw std::runtime_error("screen capture is not implemented on Windows yet, use --source test");
}

std::unique_ptr<Capture> capture_system_audio(OnAudio /*on_audio*/) {
  throw std::runtime_error("system audio is not implemented on Windows yet");
}

std::span<const EncoderChoice> h264_encoders() {
  // These read NV12 from system memory, so none needs an FFmpeg device context.
  static constexpr std::array choices{
      EncoderChoice{"h264_nvenc", nullptr},
      EncoderChoice{"h264_amf", nullptr},
      EncoderChoice{"h264_qsv", nullptr},
      EncoderChoice{"h264_mf", nullptr},
  };

  return choices;
}

}  // namespace stream_lan::platform
