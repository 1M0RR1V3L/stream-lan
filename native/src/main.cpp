#include <charconv>
#include <csignal>
#include <iostream>
#include <memory>
#include <span>
#include <string>
#include <string_view>

#include "host.hpp"
#include "pipeline.hpp"
#include "platform/platform.hpp"

namespace {

volatile std::sig_atomic_t stop_requested = 0;

void request_stop(int /*signal*/) { stop_requested = 1; }

constexpr std::int64_t kMegabit = 1'000'000;
constexpr std::int64_t kAudioBitrate = 128'000;
constexpr int kTestWidth = 1920;
constexpr int kTestHeight = 1080;

struct Arguments {
  std::string server = "ws://127.0.0.1:3001/ws";
  std::string nickname = "Native host";
  std::string source = "screen";
  int fps = 60;
  int megabits = 20;
  int slices = 1;
  bool audio = true;
  bool help = false;
};

constexpr std::string_view kUsage =
    "usage: stream-lan-host [options]\n"
    "  --server <ws-url>   signaling WebSocket (default ws://127.0.0.1:3001/ws)\n"
    "  --nickname <name>   name viewers see (default \"Native host\")\n"
    "  --source <kind>     screen: asks the desktop which one\n"
    "                      direct: first monitor, no picker (Linux: needs CAP_SYS_ADMIN)\n"
    "                      test: a pattern from memory; test-gpu: the same from GPU memory\n"
    "  --fps <n>           capture and encode rate (default 60)\n"
    "  --bitrate <mbit>    video bitrate in Mbit/s (default 20)\n"
    "  --slices <n>        slices per frame, so the encoder can work on them in parallel (default "
    "1)\n"
    "  --no-audio          leave system audio out\n";

bool parse_number(std::string_view text, int& out) {
  const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), out);

  return error == std::errc{} && end == text.data() + text.size() && out > 0;
}

bool parse_option(std::string_view flag, std::string_view value, Arguments& out) {
  if (flag == "--server") {
    out.server = value;
  } else if (flag == "--nickname") {
    out.nickname = value;
  } else if (flag == "--source" &&
             (value == "screen" || value == "direct" || value == "test" || value == "test-gpu")) {
    out.source = value;
  } else if (flag == "--fps") {
    return parse_number(value, out.fps);
  } else if (flag == "--bitrate") {
    return parse_number(value, out.megabits);
  } else if (flag == "--slices") {
    return parse_number(value, out.slices);
  } else {
    return false;
  }

  return true;
}

bool parse(std::span<char*> args, Arguments& out) {
  for (std::size_t i = 1; i < args.size(); ++i) {
    const std::string_view flag = args[i];

    if (flag == "--help" || flag == "-h") {
      out.help = true;
    } else if (flag == "--no-audio") {
      out.audio = false;
    } else if (i + 1 >= args.size() || !parse_option(flag, args[++i], out)) {
      return false;
    }
  }

  return true;
}

std::unique_ptr<stream_lan::platform::Capture> open_screen(const Arguments& arguments,
                                                           stream_lan::VideoPipeline& video) {
  namespace platform = stream_lan::platform;
  const auto on_frame = [&video](const platform::RawFrame& frame) { video.on_frame(frame); };
  const bool gpu_frames = video.reads_gpu_frames();

  if (arguments.source == "test") {
    return std::make_unique<stream_lan::TestPattern>(kTestWidth, kTestHeight, arguments.fps,
                                                     on_frame);
  }

  if (arguments.source == "test-gpu") {
    return platform::capture_gpu_test_pattern(kTestWidth, kTestHeight, arguments.fps, on_frame);
  }

  if (arguments.source == "direct") {
    return platform::capture_screen_direct(arguments.fps, gpu_frames, on_frame);
  }

  return platform::capture_screen(arguments.fps, gpu_frames, on_frame);
}

}  // namespace

int main(int argc, char** argv) try {
  // Piped to a log or a supervisor, stdout would otherwise hold the invite code in a buffer.
  std::cout << std::unitbuf;
  Arguments arguments;

  if (!parse(std::span(argv, static_cast<std::size_t>(argc)), arguments) || arguments.help) {
    std::cout << kUsage;
    return arguments.help ? 0 : 2;
  }

  std::cout << "stream-lan-host (" << stream_lan::platform::name() << ")\n";
  std::signal(SIGINT, request_stop);
  std::signal(SIGTERM, request_stop);

  // Declared before the captures, so captures stop first and never call into a dead host.
  stream_lan::Host host({arguments.server, {arguments.nickname, "#22c55e"}});
  stream_lan::VideoPipeline video(host, arguments.fps, arguments.megabits * kMegabit,
                                  arguments.slices);
  std::unique_ptr<stream_lan::AudioPipeline> audio;
  std::unique_ptr<stream_lan::platform::Capture> audio_capture;

  if (arguments.audio) {
    try {
      audio = std::make_unique<stream_lan::AudioPipeline>(host, kAudioBitrate);
      audio_capture = stream_lan::platform::capture_system_audio(
          [&audio](std::span<const float> samples) { audio->on_samples(samples); });
    } catch (const std::exception& error) {
      std::cerr << "streaming without audio: " << error.what() << '\n';
    }
  }

  const auto screen = open_screen(arguments, video);

  return host.run(stop_requested);
} catch (const std::exception& error) {
  std::cerr << "stream-lan-host: " << error.what() << '\n';
  return 1;
}
