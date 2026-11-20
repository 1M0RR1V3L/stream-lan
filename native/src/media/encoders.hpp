#pragma once

#include <cstdint>
#include <span>
#include <string>
#include <vector>

#include "media/h264.hpp"
#include "platform/platform.hpp"

struct AVBufferRef;
struct AVCodecContext;
struct AVFrame;
struct AVPacket;
struct SwsContext;

namespace stream_lan::media {

struct VideoSettings {
  int width;
  int height;
  int fps;
  std::int64_t bitrate;
};

// Hardware H.264 through FFmpeg, tuned for latency: no B-frames, a short rate-control
// buffer, and an IDR on request, so a joining viewer or a lost packet costs one frame.
class VideoEncoder {
 public:
  // Opens the first choice that works on this machine; throws when none does.
  VideoEncoder(const VideoSettings& settings, std::span<const platform::EncoderChoice> choices);
  ~VideoEncoder();
  VideoEncoder(const VideoEncoder&) = delete;
  VideoEncoder& operator=(const VideoEncoder&) = delete;

  const std::string& name() const { return name_; }
  int width() const;
  int height() const;

  // Returns the Annex B access units the encoder produced for this frame, often one.
  std::vector<Bytes> encode(const platform::RawFrame& frame, std::int64_t pts_90khz,
                            bool keyframe);

 private:
  bool open(const VideoSettings& settings, const platform::EncoderChoice& choice);
  void close();

  AVCodecContext* context_ = nullptr;
  AVBufferRef* device_ = nullptr;
  AVFrame* nv12_ = nullptr;
  AVFrame* surface_ = nullptr;
  AVFrame* source_ = nullptr;
  AVPacket* packet_ = nullptr;
  SwsContext* convert_ = nullptr;
  int convert_format_ = -1;
  std::string name_;
  std::int64_t last_pts_ = -1;
};

// Opus through FFmpeg's libopus wrapper: 48 kHz stereo, 10 ms frames, CELT low delay.
class AudioEncoder {
 public:
  explicit AudioEncoder(std::int64_t bitrate);
  ~AudioEncoder();
  AudioEncoder(const AudioEncoder&) = delete;
  AudioEncoder& operator=(const AudioEncoder&) = delete;

  // Interleaved samples one `encode` call takes.
  std::size_t frame_samples() const;
  std::vector<Bytes> encode(std::span<const float> samples);

 private:
  AVCodecContext* context_ = nullptr;
  AVFrame* frame_ = nullptr;
  AVPacket* packet_ = nullptr;
  std::int64_t pts_ = 0;
};

}  // namespace stream_lan::media
