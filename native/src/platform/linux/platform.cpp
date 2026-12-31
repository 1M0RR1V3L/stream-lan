#include "platform/platform.hpp"

#include <systemd/sd-bus.h>
#include <unistd.h>

#include <array>
#include <cstdint>
#include <iostream>

namespace stream_lan::platform {

namespace {

// rtkit's default floor is -15; -10 leaves room for PipeWire's own threads above us.
constexpr std::int32_t kNice = -10;

}  // namespace

std::string_view name() { return "linux"; }

std::span<const EncoderChoice> h264_encoders() {
  // VA-API first: it reads GPU surfaces, so DMA-BUF capture stays on the GPU. NVENC reads
  // NV12 from memory here, which still beats software, for NVIDIA cards without VA-API.
  static constexpr std::array choices{
      EncoderChoice{"h264_vaapi", "vaapi"},
      EncoderChoice{"h264_nvenc", nullptr},
  };

  return choices;
}

// VA surfaces need nothing extra to be a video processor target.
void prepare_surfaces(AVBufferRef* /*frames*/) {}

void raise_thread_priority() {
  // An unprivileged process cannot lower its own nice value; rtkit, which PipeWire already
  // relies on, does it on request over the system bus.
  sd_bus* bus = nullptr;

  if (sd_bus_open_system(&bus) < 0) {
    return;
  }

  sd_bus_error error = SD_BUS_ERROR_NULL;
  const int result =
      sd_bus_call_method(bus, "org.freedesktop.RealtimeKit1", "/org/freedesktop/RealtimeKit1",
                         "org.freedesktop.RealtimeKit1", "MakeThreadHighPriority", &error, nullptr,
                         "ti", static_cast<std::uint64_t>(gettid()), kNice);

  if (result < 0) {
    std::cerr << "thread priority unchanged: "
              << (error.message != nullptr ? error.message : "rtkit unavailable") << '\n';
  }

  sd_bus_error_free(&error);
  sd_bus_flush_close_unref(bus);
}

}  // namespace stream_lan::platform
