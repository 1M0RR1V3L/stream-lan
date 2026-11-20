#pragma once

#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

#include "host.hpp"
#include "media/audio_chunker.hpp"
#include "media/encoders.hpp"
#include "platform/platform.hpp"

namespace stream_lan {

// Capture frame in, H.264 out to every viewer, on the capture thread itself: no queue
// between capture and encode, so a slow encode makes the capture skip frames instead of
// adding latency.
class VideoPipeline {
 public:
  // Throws when this machine has no hardware H.264 encoder.
  VideoPipeline(Host& host, int fps, std::int64_t bitrate, int slices);
  ~VideoPipeline();
  VideoPipeline(const VideoPipeline&) = delete;
  VideoPipeline& operator=(const VideoPipeline&) = delete;

  // Whether the capture may hand over GPU frames instead of CPU pixels.
  bool reads_gpu_frames() const { return gpu_frames_; }
  int source_width() const { return source_width_.load(std::memory_order_relaxed); }
  int source_height() const { return source_height_.load(std::memory_order_relaxed); }
  void on_frame(const platform::RawFrame& frame);

 private:
  void refresh(const std::stop_token& stop);
  void broadcast(std::vector<media::Bytes> units, std::chrono::duration<double> at);
  void report(std::chrono::steady_clock::time_point now);
  void schedule(std::chrono::steady_clock::time_point now);

  Host& host_;
  int fps_;
  std::int64_t bitrate_;
  int slices_;
  std::chrono::duration<double> interval_;
  bool gpu_frames_ = false;
  std::atomic<int> source_width_{0};
  std::atomic<int> source_height_{0};
  // The capture thread and the refresh thread both drive the encoder.
  std::mutex mutex_;
  std::unique_ptr<media::VideoEncoder> encoder_;
  std::chrono::steady_clock::time_point last_encode_{};
  // When the next frame is due at the stream rate.
  std::chrono::steady_clock::time_point next_due_{};
  // A newer picture than the last one encoded is waiting in the encoder (`update`).
  bool pending_ = false;
  std::chrono::steady_clock::time_point window_start_ = std::chrono::steady_clock::now();
  int frames_ = 0;
  std::int64_t bytes_ = 0;
  std::chrono::duration<double> encoding_{0};
  int skipped_ = 0;
  std::jthread refresher_;
};

// System audio in, Opus out. Timestamps count samples instead of reading the clock, so the
// audio track never jitters; the first buffer sets its offset from the stream start.
class AudioPipeline {
 public:
  AudioPipeline(Host& host, std::int64_t bitrate);

  void on_samples(std::span<const float> samples);

 private:
  Host& host_;
  media::AudioEncoder encoder_;
  media::AudioChunker chunker_;
  std::optional<std::chrono::duration<double>> origin_;
  std::uint64_t encoded_samples_ = 0;
};

// A generated picture at a steady rate, standing in for screen capture when testing.
class TestPattern final : public platform::Capture {
 public:
  TestPattern(int width, int height, int fps, platform::OnFrame on_frame);
  ~TestPattern() override;

 private:
  std::jthread thread_;
};

}  // namespace stream_lan
