#include <csignal>
#include <filesystem>
#include <iostream>
#include <span>
#include <string>
#include <string_view>

#include "host.hpp"
#include "media/samples.hpp"
#include "platform/platform.hpp"

namespace {

volatile std::sig_atomic_t stop_requested = 0;

void request_stop(int /*signal*/) { stop_requested = 1; }

struct Arguments {
  std::string server = "ws://127.0.0.1:3001/ws";
  std::string nickname = "Native host";
  std::filesystem::path samples = STREAM_LAN_SAMPLES_DIR;
  bool help = false;
};

constexpr std::string_view kUsage =
    "usage: stream-lan-host [--server <ws-url>] [--nickname <name>] [--samples <dir>]\n"
    "  --server    signaling WebSocket (default ws://127.0.0.1:3001/ws)\n"
    "  --nickname  name viewers see (default \"Native host\")\n"
    "  --samples   libdatachannel streamer samples, with h264/ and opus/\n";

bool parse(std::span<char*> args, Arguments& out) {
  for (std::size_t i = 1; i < args.size(); ++i) {
    const std::string_view flag = args[i];

    if (flag == "--help" || flag == "-h") {
      out.help = true;
      continue;
    }

    if (i + 1 >= args.size()) {
      return false;
    }

    const std::string value = args[++i];

    if (flag == "--server") {
      out.server = value;
    } else if (flag == "--nickname") {
      out.nickname = value;
    } else if (flag == "--samples") {
      out.samples = value;
    } else {
      return false;
    }
  }

  return true;
}

std::vector<stream_lan::media::VideoFrame> load_video(const std::filesystem::path& directory) {
  std::vector<stream_lan::media::VideoFrame> frames;

  for (auto& sample : stream_lan::media::load_samples(directory, ".h264")) {
    if (auto frame = stream_lan::media::video_frame(std::move(sample))) {
      frames.push_back(std::move(*frame));
    }
  }

  return frames;
}

}  // namespace

int main(int argc, char** argv) {
  // Piped to a log or a supervisor, stdout would otherwise hold the invite code in a buffer.
  std::cout << std::unitbuf;
  Arguments arguments;

  if (!parse(std::span(argv, static_cast<std::size_t>(argc)), arguments) || arguments.help) {
    std::cout << kUsage;
    return arguments.help ? 0 : 2;
  }

  auto video = load_video(arguments.samples / "h264");
  auto audio = stream_lan::media::load_samples(arguments.samples / "opus", ".opus");

  if (video.empty() || audio.empty()) {
    std::cerr << "no samples in " << arguments.samples.string() << '\n';
    return 1;
  }

  std::cout << "stream-lan-host (" << stream_lan::platform::name() << "), " << video.size()
            << " video frames, " << audio.size() << " audio packets\n";

  std::signal(SIGINT, request_stop);
  std::signal(SIGTERM, request_stop);

  stream_lan::Host host({arguments.server, {arguments.nickname, "#22c55e"}, std::move(video),
                         std::move(audio)});

  return host.run(stop_requested);
}
