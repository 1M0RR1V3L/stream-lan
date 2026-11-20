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
// A screen that sent nothing for this long is static; a waiting viewer gets the last frame.
constexpr auto kStaticAfter = std::chrono::milliseconds(100);
constexpr auto kRefreshCheck = std::chrono::milliseconds(5);
// A frame this close to its turn counts as on time, so a 120 Hz source feeding a 60 fps
// stream keeps every other frame instead of slipping to every third.
constexpr double kEarlyFraction = 0.25;

}  // namespace

VideoPipeline::VideoPipeline(Host& host, int fps, std::int64_t bitrate, int slices)
    : host_(host), fps_(fps), bitrate_(bitrate), slices_(slices), interval_(1.0 / fps) {
  // Opening once at startup turns "no encoder" into an error before anyone joins.
  encoder_ = std::make_unique<media::VideoEncoder>(
      media::VideoSettings{kProbeWidth, kProbeHeight, fps_, bitrate_, slices_},
      platform::h264_encoders());
  gpu_frames_ = encoder_->reads_gpu_frames();
  std::cout << "video encoder: " << encoder_->name() << (gpu_frames_ ? " (GPU frames)" : "")
            << '\n';
  refresher_ = std::jthread([this](const std::stop_token& stop) { refresh(stop); });
}

VideoPipeline::~VideoPipeline() {
  refresher_.request_stop();
  refresher_.join();
}

void VideoPipeline::on_frame(const platform::RawFrame& frame) {
  thread_local bool raised = false;

  if (!raised) {
    platform::raise_thread_priority();
    raised = true;
  }

  source_width_.store(frame.width, std::memory_order_relaxed);
  source_height_.store(frame.height, std::memory_order_relaxed);

  // Nobody watching or stream paused: skip the GPU work, and resume or next viewer gets an IDR.
  if (!host_.has_viewers() || host_.paused()) {
    return;
  }

  const std::lock_guard lock(mutex_);

  // An unchanged screen costs nothing to skip, unless a viewer is waiting for a keyframe.
  if (!frame.changed && !host_.keyframe_pending()) {
    ++skipped_;
    return;
  }

  // A resized window, a new monitor or a new capture device needs a new encoder.
  if (encoder_->width() != frame.width || encoder_->height() != frame.height ||
      !encoder_->uses_device(frame.device)) {
    encoder_ = std::make_unique<media::VideoEncoder>(
        media::VideoSettings{frame.width, frame.height, fps_, bitrate_, slices_, frame.device},
        platform::h264_encoders());
    std::cout << "video encoder: " << encoder_->name() << ' ' << frame.width << 'x' << frame.height
              << '\n';
  }

  const auto started = steady_clock::now();

  // Compositors deliver at the monitor's rate whatever the stream asked for; a frame
  // ahead of the stream rate only replaces the picture the refresh thread may send.
  if (started < next_due_ - interval_ * kEarlyFraction && !host_.keyframe_pending()) {
    encoder_->update(frame);
    pending_ = true;
    return;
  }

  const duration<double> at = frame.captured - host_.started();
  const bool keyframe = host_.take_keyframe_request();
  auto units = encoder_->encode(frame, static_cast<std::int64_t>(at.count() * kPtsClock), keyframe);
  const auto finished = steady_clock::now();
  last_encode_ = finished;
  pending_ = false;
  schedule(started);
  broadcast(std::move(units), at);
  ++frames_;
  encoding_ += finished - started;
  report(finished);
}

void VideoPipeline::refresh(const std::stop_token& stop) {
  while (!stop.stop_requested()) {
    std::this_thread::sleep_for(kRefreshCheck);

    if (!host_.has_viewers() || host_.paused()) {
      continue;
    }

    const std::lock_guard lock(mutex_);
    const auto now = steady_clock::now();
    // A waiting keyframe goes out once the capture has gone quiet; a held-back picture
    // goes out once its turn in the stream rate has come.
    const bool keyframe = host_.keyframe_pending() && last_encode_ != steady_clock::time_point{} &&
                          now - last_encode_ >= kStaticAfter;
    const bool held = pending_ && now >= next_due_;

    if (!keyframe && !held) {
      continue;
    }

    try {
      const duration<double> at = now - host_.started();
      broadcast(encoder_->repeat(static_cast<std::int64_t>(at.count() * kPtsClock),
                                 host_.take_keyframe_request()),
                at);
      last_encode_ = now;
      pending_ = false;
      schedule(now);
    } catch (const std::exception& error) {
      std::cerr << "keyframe refresh failed: " << error.what() << '\n';
    }
  }
}

void VideoPipeline::schedule(steady_clock::time_point now) {
  const auto interval = std::chrono::duration_cast<steady_clock::duration>(interval_);
  // Deadlines, not gaps, so the rate averages out to the stream rate; a long pause does
  // not earn a burst afterwards.
  next_due_ += interval;

  if (next_due_ < now) {
    next_due_ = now + interval;
  }
}

void VideoPipeline::broadcast(std::vector<media::Bytes> units, duration<double> at) {
  for (auto& unit : units) {
    bytes_ += static_cast<std::int64_t>(unit.size());

    if (const auto video = media::video_frame(std::move(unit))) {
      host_.broadcast_video(*video, at);
    }
  }
}

void VideoPipeline::report(steady_clock::time_point now) {
  const duration<double> window = now - window_start_;

  if (window < kReportEvery) {
    return;
  }

  std::cout << std::fixed << std::setprecision(1) << "video: " << frames_ / window.count()
            << " fps, encode " << 1000.0 * encoding_.count() / frames_ << " ms/frame, "
            << static_cast<double>(bytes_) * 8.0 / window.count() / 1e6 << " Mbit/s, " << skipped_
            << " unchanged frames skipped\n";
  window_start_ = now;
  frames_ = 0;
  bytes_ = 0;
  skipped_ = 0;
  encoding_ = duration<double>{0};
}

AudioPipeline::AudioPipeline(Host& host, std::int64_t bitrate)
    : host_(host), encoder_(bitrate), chunker_(encoder_.frame_samples()) {}

void AudioPipeline::on_samples(std::span<const float> samples) {
  if (!origin_) {
    platform::raise_thread_priority();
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
        std::vector<std::byte> pixels(static_cast<std::size_t>(stride) *
                                      static_cast<std::size_t>(height));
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
          std::this_thread::sleep_until(start + std::chrono::duration_cast<steady_clock::duration>(
                                                    interval * static_cast<double>(tick + 1)));
        }
      }) {}

TestPattern::~TestPattern() {
  thread_.request_stop();
  thread_.join();
}

}  // namespace stream_lan
