#include <charconv>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <iostream>
#include <memory>
#include <mutex>
#include <span>
#include <string>
#include <string_view>
#include <thread>

#include "host.hpp"
#include "pipeline.hpp"
#include "platform/platform.hpp"
#include "random_id.hpp"
#include "remote_signaling.hpp"
#include "server/web_server.hpp"

namespace {

volatile std::sig_atomic_t stop_requested = 0;

void request_stop(int /*signal*/) { stop_requested = 1; }

constexpr std::int64_t kMegabit = 1'000'000;
constexpr std::int64_t kAudioBitrate = 128'000;
constexpr int kTestWidth = 1920;
constexpr int kTestHeight = 1080;
// DEFAULT_MAX_VIEWERS in web/packages/shared/src/protocol.ts.
constexpr std::size_t kMaxViewers = 6;
constexpr std::size_t kIdLength = 21;
constexpr std::size_t kInviteLength = 8;

struct Arguments {
  std::string server;
  int port = 3000;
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
    "  --port <n>          port for viewers: the web app and signaling (default 3000)\n"
    "  --server <ws-url>   use a separate signaling server instead, such as\n"
    "                      ws://127.0.0.1:3001/ws for web/apps/server\n"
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
  } else if (flag == "--port") {
    return parse_number(value, out.port);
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

std::string describe_source(const Arguments& arguments, const stream_lan::VideoPipeline& video) {
  std::string label = "Screen or window";

  if (arguments.source == "test") {
    label = "Test pattern";
  } else if (arguments.source == "test-gpu") {
    label = "GPU test pattern";
  } else if (arguments.source == "direct") {
    label = "Primary display (direct)";
  }

  const int width = video.source_width();
  const int height = video.source_height();

  if (width > 0 && height > 0) {
    label += " (" + std::to_string(width) + "x" + std::to_string(height) + ")";
  }

  return label;
}

struct SourceCommandLoop {
  std::mutex mutex;
  std::condition_variable cv;
  bool pending = false;
  bool switching = false;
  std::string error;

  void request_switch() {
    {
      const std::lock_guard lock(mutex);
      if (pending || switching) {
        return;
      }
      pending = true;
      switching = true;
      error.clear();
    }
    cv.notify_one();
  }

  stream_lan::server::SourceStatus status(std::string description) {
    const std::lock_guard lock(mutex);
    return {std::move(description), switching, error};
  }
};

// Serves the room itself: viewers open this machine's address in a browser.
int serve(stream_lan::Host& host, stream_lan::VideoPipeline& video, const Arguments& arguments,
          const stream_lan::signaling::Profile& profile) {
  using stream_lan::random_id;
  auto screen = open_screen(arguments, video);
  const std::string code = random_id("", stream_lan::kInviteAlphabet, kInviteLength);
  const std::string control_token = random_id("", stream_lan::kIdAlphabet, kIdLength);
  SourceCommandLoop source_loop;

  stream_lan::server::WebServer server(
      arguments.port,
      {random_id("room_", stream_lan::kIdAlphabet, kIdLength), code,
       random_id("peer_", stream_lan::kIdAlphabet, kIdLength), profile, kMaxViewers},
      host,
      {control_token, [&source_loop] { source_loop.request_switch(); },
       [&source_loop, &arguments, &video] {
         return source_loop.status(describe_source(arguments, video));
       }});
  host.attach([&server](const std::string& frame) { server.from_host(frame); });

  std::cout << "room ready, invite code: " << code.substr(0, 4) << '-' << code.substr(4)
            << "\nviewers open http://<this machine's address>:" << arguments.port << "/r/" << code
            << " (here: http://localhost:" << arguments.port << "/r/" << code << ")\n"
            << "control panel: http://localhost:" << arguments.port
            << "/control?token=" << control_token << '\n';

  while (stop_requested == 0) {
    bool do_switch = false;
    {
      std::unique_lock lock(source_loop.mutex);
      // Wakes periodically so SIGINT/SIGTERM is seen without touching a mutex in the handler.
      source_loop.cv.wait_for(lock, std::chrono::milliseconds(100),
                              [&source_loop] { return source_loop.pending; });
      if (stop_requested != 0) {
        break;
      }
      if (source_loop.pending) {
        source_loop.pending = false;
        do_switch = true;
      }
    }

    if (do_switch) {
      std::string next_error;
      try {
        auto next = open_screen(arguments, video);
        screen = std::move(next);
        host.request_keyframe();
      } catch (const std::exception& error) {
        next_error = error.what();
        std::cerr << "source switch failed: " << next_error << '\n';
      }

      const std::lock_guard lock(source_loop.mutex);
      source_loop.switching = false;
      source_loop.error = std::move(next_error);
    }
  }

  screen.reset();
  // The links send through the server, so they go first.
  host.close_all();
  host.attach(nullptr);

  return 0;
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
  const stream_lan::signaling::Profile profile{arguments.nickname, "#22c55e"};
  stream_lan::Host host;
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

  if (arguments.server.empty()) {
    return serve(host, video, arguments, profile);
  }

  const auto screen = open_screen(arguments, video);

  return stream_lan::run_remote(host, arguments.server, profile, stop_requested);
} catch (const std::exception& error) {
  std::cerr << "stream-lan-host: " << error.what() << '\n';
  return 1;
}
