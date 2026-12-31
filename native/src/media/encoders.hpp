#pragma once

#include <cstdint>
#include <memory>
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
  int slices = 1;
  // A device the capture already owns (Windows D3D11), so frames need no copy between GPUs.
  AVBufferRef* device = nullptr;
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
  // True when the encoder reads GPU surfaces, so capture can hand over GPU frames.
  bool reads_gpu_frames() const;
  bool uses_device(const AVBufferRef* device) const;

  // Returns the Annex B access units the encoder produced for this frame, often one.
  std::vector<Bytes> encode(const platform::RawFrame& frame, std::int64_t pts_90khz, bool keyframe);
  // Takes the frame in as the last one without encoding it, for a frame that came too
  // soon: `repeat` encodes it later if nothing newer arrives.
  void update(const platform::RawFrame& frame);
  // Encodes the last frame again: a static screen sends nothing, but a new viewer still
  // needs a keyframe of it.
  std::vector<Bytes> repeat(std::int64_t pts_90khz, bool keyframe);

 private:
  bool open(const VideoSettings& settings, const platform::EncoderChoice& choice);
  void close();
  void convert_on_cpu(const platform::RawFrame& frame);
  std::vector<Bytes> send(AVFrame* input, std::int64_t pts_90khz, bool keyframe);

  AVCodecContext* context_ = nullptr;
  AVBufferRef* device_ = nullptr;
  AVFrame* nv12_ = nullptr;
  AVFrame* surface_ = nullptr;
  AVFrame* source_ = nullptr;
  AVPacket* packet_ = nullptr;
  AVFrame* last_ = nullptr;
  SwsContext* convert_ = nullptr;
  int convert_format_ = -1;
  std::unique_ptr<platform::FrameImporter> importer_;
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
