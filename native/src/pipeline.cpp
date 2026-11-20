#include "pipeline.hpp"

#include <iomanip>
#include <iostream>
#include <vector>

#include "media/test_pattern.hpp"

namespace stream_lan {

namespace {

using std::chrono::duration;
using std::chrono::steady_clock;

constexpr double kPtsClock = 90'000.0;
constexpr double kAudioRate = 48'000.0;
constexpr std::uint64_t kStereo = 2;
constexpr auto kReportEvery = std::chrono::seconds(5);
constexpr int kProbeWidth = 1280;
constexpr int kProbeHeight = 720;

}  // namespace

VideoPipeline::VideoPipeline(Host& host, int fps, std::int64_t bitrate)
    : host_(host), fps_(fps), bitrate_(bitrate) {
  // Opening once at startup turns "no encoder" into an error before anyone joins.
  encoder_ = std::make_unique<media::VideoEncoder>(
      media::VideoSettings{kProbeWidth, kProbeHeight, fps_, bitrate_}, platform::h264_encoders());
  std::cout << "video encoder: " << encoder_->name() << '\n';
}

void VideoPipeline::on_frame(const platform::RawFrame& frame) {
  // Nobody watching: skip the GPU work, and the next viewer gets a fresh IDR anyway.
  if (!host_.has_viewers()) {
    return;
  }

  // A resized window or a new monitor changes the size; the encoder is sized once.
  if (encoder_->width() != frame.width || encoder_->height() != frame.height) {
    encoder_ = std::make_unique<media::VideoEncoder>(
        media::VideoSettings{frame.width, frame.height, fps_, bitrate_}, platform::h264_encoders());
    std::cout << "video encoder: " << encoder_->name() << ' ' << frame.width << 'x'
              << frame.height << '\n';
  }

  const duration<double> at = frame.captured - host_.started();
  const auto started = steady_clock::now();
  const bool keyframe = host_.take_keyframe_request();
  auto units = encoder_->encode(frame, static_cast<std::int64_t>(at.count() * kPtsClock), keyframe);
  const auto finished = steady_clock::now();

  for (auto& unit : units) {
    bytes_ += static_cast<std::int64_t>(unit.size());

    if (const auto video = media::video_frame(std::move(unit))) {
      host_.broadcast_video(*video, at);
    }
  }

  ++frames_;
  encoding_ += finished - started;
  report(finished);
}

void VideoPipeline::report(steady_clock::time_point now) {
  const duration<double> window = now - window_start_;

  if (window < kReportEvery) {
    return;
  }

  std::cout << std::fixed << std::setprecision(1) << "video: " << frames_ / window.count()
            << " fps, encode " << 1000.0 * encoding_.count() / frames_ << " ms/frame, "
            << static_cast<double>(bytes_) * 8.0 / window.count() / 1e6 << " Mbit/s\n";
  window_start_ = now;
  frames_ = 0;
  bytes_ = 0;
  encoding_ = duration<double>{0};
}

AudioPipeline::AudioPipeline(Host& host, std::int64_t bitrate)
    : host_(host), encoder_(bitrate), chunker_(encoder_.frame_samples()) {}

void AudioPipeline::on_samples(std::span<const float> samples) {
  if (!origin_) {
    origin_ = steady_clock::now() - host_.started();
  }

  chunker_.push(samples, [this](std::span<const float> frame) {
    const duration<double> at =
        *origin_ + duration<double>(static_cast<double>(encoded_samples_) / kAudioRate);
    encoded_samples_ += frame.size() / kStereo;

    // Encoding while nobody listens keeps the Opus state warm and costs almost nothing.
    for (const auto& packet : encoder_.encode(frame)) {
      host_.broadcast_audio(packet, at);
    }
  });
}

TestPattern::TestPattern(int width, int height, int fps, platform::OnFrame on_frame)
    : thread_([=](const std::stop_token& stop) {
        const auto stride = width * 4;
        std::vector<std::byte> pixels(static_cast<std::size_t>(stride) * static_cast<std::size_t>(height));
        const auto interval = duration<double>(1.0 / fps);
        const auto start = steady_clock::now();

        for (std::uint64_t tick = 0; !stop.stop_requested(); ++tick) {
          media::paint_test_pattern(pixels, width, height, tick);
          try {
            on_frame({pixels.data(), width, height, stride, platform::PixelFormat::Bgrx,
                      steady_clock::now()});
          } catch (const std::exception& error) {
            std::cerr << "video frame dropped: " << error.what() << '\n';
          }
          std::this_thread::sleep_until(
              start + std::chrono::duration_cast<steady_clock::duration>(interval * static_cast<double>(tick + 1)));
        }
      }) {}

TestPattern::~TestPattern() {
  thread_.request_stop();
  thread_.join();
}

}  // namespace stream_lan
