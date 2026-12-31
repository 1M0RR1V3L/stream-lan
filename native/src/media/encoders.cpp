#include "media/encoders.hpp"

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>
}

#include <algorithm>
#include <array>
#include <iostream>
#include <stdexcept>
#include <string_view>

namespace stream_lan::media {

namespace {

constexpr int kPtsClock = 90'000;
constexpr int kAudioRate = 48'000;
constexpr int kStereo = 2;
constexpr int kKeyframeSeconds = 10;
// The encoder holds a few surfaces, the repeat keeps one, and the next frame needs one.
constexpr int kSurfacePool = 8;

std::string describe(int error) {
  std::array<char, AV_ERROR_MAX_STRING_SIZE> text{};
  av_strerror(error, text.data(), text.size());

  return text.data();
}

void check(int result, const char* what) {
  if (result < 0) {
    throw std::runtime_error(std::string(what) + ": " + describe(result));
  }
}

AVPixelFormat source_format(platform::PixelFormat format) {
  switch (format) {
    case platform::PixelFormat::Bgrx:
      return AV_PIX_FMT_BGR0;
    case platform::PixelFormat::Bgra:
      return AV_PIX_FMT_BGRA;
    case platform::PixelFormat::Rgbx:
      return AV_PIX_FMT_RGB0;
    case platform::PixelFormat::Rgba:
      return AV_PIX_FMT_RGBA;
  }

  return AV_PIX_FMT_BGR0;
}

// Each vendor names its low-latency switches differently; unknown keys stay unused.
AVDictionary* latency_options(std::string_view encoder) {
  AVDictionary* options = nullptr;

  if (encoder == "h264_nvenc") {
    av_dict_set(&options, "preset", "p1", 0);
    av_dict_set(&options, "tune", "ull", 0);
    av_dict_set(&options, "zerolatency", "1", 0);
    av_dict_set(&options, "delay", "0", 0);
    av_dict_set(&options, "forced-idr", "1", 0);
  } else if (encoder == "h264_vaapi") {
    av_dict_set(&options, "async_depth", "1", 0);
    // Identifier, timing and recovery-point SEI ride every frame and no browser reads them.
    av_dict_set(&options, "sei", "0", 0);
  } else if (encoder == "h264_qsv") {
    av_dict_set(&options, "async_depth", "1", 0);
  } else if (encoder == "h264_amf") {
    av_dict_set(&options, "usage", "ultralowlatency", 0);
    av_dict_set(&options, "latency", "1", 0);
    av_dict_set(&options, "filler_data", "0", 0);
    av_dict_set(&options, "header_insertion_mode", "idr", 0);
  } else if (encoder == "h264_mf") {
    av_dict_set(&options, "hw_encoding", "1", 0);
    av_dict_set(&options, "scenario", "display_remoting", 0);
  }

  return options;
}

// The pixel format a codec reads from `device`'s frames, or AV_PIX_FMT_NONE.
AVPixelFormat device_format(const AVCodec* codec, AVHWDeviceType device) {
  for (int i = 0;; ++i) {
    const AVCodecHWConfig* config = avcodec_get_hw_config(codec, i);

    if (config == nullptr) {
      return AV_PIX_FMT_NONE;
    }

    if ((config->methods & AV_CODEC_HW_CONFIG_METHOD_HW_FRAMES_CTX) != 0 &&
        config->device_type == device) {
      return config->pix_fmt;
    }
  }
}

}  // namespace

VideoEncoder::VideoEncoder(const VideoSettings& settings,
                           std::span<const platform::EncoderChoice> choices) {
  std::string tried;

  for (const auto& choice : choices) {
    if (open(settings, choice)) {
      name_ = choice.encoder;
      return;
    }

    close();
    tried += tried.empty() ? choice.encoder : std::string(", ") + choice.encoder;
  }

  throw std::runtime_error("no hardware H.264 encoder works here (tried " + tried + ")");
}

VideoEncoder::~VideoEncoder() { close(); }

int VideoEncoder::width() const { return context_->width; }

int VideoEncoder::height() const { return context_->height; }

bool VideoEncoder::reads_gpu_frames() const { return context_->hw_frames_ctx != nullptr; }

bool VideoEncoder::uses_device(const AVBufferRef* device) const {
  return device == nullptr || (device_ != nullptr && device_->data == device->data);
}

bool VideoEncoder::open(const VideoSettings& settings, const platform::EncoderChoice& choice) {
  const AVCodec* codec = avcodec_find_encoder_by_name(choice.encoder);

  if (codec == nullptr) {
    return false;
  }

  AVPixelFormat surface_format = AV_PIX_FMT_NONE;

  if (choice.device != nullptr) {
    const AVHWDeviceType type = av_hwdevice_find_type_by_name(choice.device);
    surface_format = device_format(codec, type);

    if (surface_format == AV_PIX_FMT_NONE) {
      return false;
    }

    const auto* shared = settings.device != nullptr
                             ? reinterpret_cast<const AVHWDeviceContext*>(settings.device->data)
                             : nullptr;

    if (shared != nullptr && shared->type == type) {
      device_ = av_buffer_ref(settings.device);
    } else if (av_hwdevice_ctx_create(&device_, type, nullptr, nullptr, 0) < 0) {
      return false;
    }
  }

  context_ = avcodec_alloc_context3(codec);
  context_->width = settings.width;
  context_->height = settings.height;
  context_->time_base = {1, kPtsClock};
  context_->framerate = {settings.fps, 1};
  // A periodic IDR bounds how long a lost packet can smear the picture; joins ask for one.
  context_->gop_size = settings.fps * kKeyframeSeconds;
  context_->max_b_frames = 0;
  context_->bit_rate = settings.bitrate;
  context_->rc_max_rate = settings.bitrate;
  // A quarter second of buffer keeps frame sizes, and so network bursts, close to the mean.
  context_->rc_buffer_size = static_cast<int>(settings.bitrate / 4);
  context_->flags |= AV_CODEC_FLAG_LOW_DELAY;
  context_->slices = settings.slices;
  // Tagged in the stream so the viewer's decoder converts back with the same matrix.
  context_->colorspace = AVCOL_SPC_BT709;
  context_->color_primaries = AVCOL_PRI_BT709;
  context_->color_trc = AVCOL_TRC_BT709;
  context_->color_range = AVCOL_RANGE_MPEG;
  // ponytail: Constrained Baseline is the one H.264 profile every browser must decode
  // (RFC 7742); negotiating Constrained High per room would buy CABAC's efficiency.
  context_->profile = AV_PROFILE_H264_CONSTRAINED_BASELINE;
  context_->pix_fmt = device_ != nullptr ? surface_format : AV_PIX_FMT_NV12;

  if (device_ != nullptr) {
    AVBufferRef* frames = av_hwframe_ctx_alloc(device_);
    auto* pool = reinterpret_cast<AVHWFramesContext*>(frames->data);
    pool->format = surface_format;
    pool->sw_format = AV_PIX_FMT_NV12;
    pool->width = settings.width;
    pool->height = settings.height;
    pool->initial_pool_size = kSurfacePool;
    platform::prepare_surfaces(frames);

    if (av_hwframe_ctx_init(frames) < 0) {
      av_buffer_unref(&frames);
      return false;
    }

    context_->hw_frames_ctx = frames;
  }

  AVDictionary* options = latency_options(choice.encoder);
  const int opened = avcodec_open2(context_, codec, &options);
  av_dict_free(&options);

  if (opened < 0) {
    return false;
  }

  nv12_ = av_frame_alloc();
  nv12_->format = AV_PIX_FMT_NV12;
  nv12_->width = settings.width;
  nv12_->height = settings.height;
  check(av_frame_get_buffer(nv12_, 0), "NV12 frame");
  surface_ = av_frame_alloc();
  source_ = av_frame_alloc();
  last_ = av_frame_alloc();
  packet_ = av_packet_alloc();

  return true;
}

void VideoEncoder::close() {
  importer_.reset();
  av_frame_free(&last_);
  sws_freeContext(convert_);
  convert_ = nullptr;
  av_packet_free(&packet_);
  if (source_ != nullptr) {
    // Detach the borrowed capture pixels so freeing the frame does not touch them.
    source_->data[0] = nullptr;
  }
  av_frame_free(&source_);
  av_frame_free(&surface_);
  av_frame_free(&nv12_);
  avcodec_free_context(&context_);
  av_buffer_unref(&device_);
}

void VideoEncoder::convert_on_cpu(const platform::RawFrame& frame) {
  // ponytail: the shared-memory path converts RGB to NV12 on the CPU, sliced across cores,
  // then uploads; GPU frames (DMA-BUF, D3D11) take the importer instead.
  const AVPixelFormat format = source_format(frame.format);

  if (convert_ == nullptr || convert_format_ != format) {
    sws_freeContext(convert_);
    convert_ = sws_alloc_context();
    av_opt_set_int(convert_, "srcw", frame.width, 0);
    av_opt_set_int(convert_, "srch", frame.height, 0);
    av_opt_set_int(convert_, "src_format", format, 0);
    av_opt_set_int(convert_, "dstw", context_->width, 0);
    av_opt_set_int(convert_, "dsth", context_->height, 0);
    av_opt_set_int(convert_, "dst_format", AV_PIX_FMT_NV12, 0);
    av_opt_set_int(convert_, "sws_flags", SWS_FAST_BILINEAR, 0);
    av_opt_set_int(convert_, "threads", 0, 0);
    check(sws_init_context(convert_, nullptr, nullptr), "RGB to NV12 conversion");
    // Full-range RGB in, limited-range BT.709 out, matching the tags on the stream.
    const int* bt709 = sws_getCoefficients(SWS_CS_ITU709);
    sws_setColorspaceDetails(convert_, bt709, 1, bt709, 0, 0, 1 << 16, 1 << 16);
    convert_format_ = format;
  }

  check(av_frame_make_writable(nv12_), "NV12 frame");
  source_->format = format;
  source_->width = frame.width;
  source_->height = frame.height;
  // The capture owns the pixels; the frame only points at them for this call.
  source_->data[0] = const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(frame.data));
  source_->linesize[0] = frame.stride;
  check(sws_scale_frame(convert_, nv12_, source_), "RGB to NV12 conversion");
}

std::vector<Bytes> VideoEncoder::encode(const platform::RawFrame& frame, std::int64_t pts_90khz,
                                        bool keyframe) {
  update(frame);

  return send(last_, pts_90khz, keyframe);
}

void VideoEncoder::update(const platform::RawFrame& frame) {
  const bool on_gpu = frame.data == nullptr;

  if (on_gpu) {
    if (context_->hw_frames_ctx == nullptr) {
      throw std::runtime_error(name_ + " cannot read frames from GPU memory");
    }

    if (!importer_) {
      importer_ = platform::frame_importer(device_, context_->width, context_->height);
    }

    if (!importer_) {
      throw std::runtime_error("no GPU import for " + name_ + " on this system");
    }
  } else {
    convert_on_cpu(frame);
  }

  AVFrame* input = nv12_;

  if (context_->hw_frames_ctx != nullptr) {
    av_frame_unref(surface_);
    check(av_hwframe_get_buffer(context_->hw_frames_ctx, surface_, 0), "GPU surface");

    if (on_gpu) {
      importer_->import(frame, surface_);
    } else {
      check(av_hwframe_transfer_data(surface_, nv12_, 0), "GPU upload");
    }

    input = surface_;
  }

  av_frame_unref(last_);
  check(av_frame_ref(last_, input), "keep frame");
}

std::vector<Bytes> VideoEncoder::repeat(std::int64_t pts_90khz, bool keyframe) {
  if (last_->buf[0] == nullptr) {
    return {};
  }

  return send(last_, pts_90khz, keyframe);
}

std::vector<Bytes> VideoEncoder::send(AVFrame* input, std::int64_t pts_90khz, bool keyframe) {
  // Two captures in the same tick would repeat a pts, which encoders reject.
  last_pts_ = std::max(pts_90khz, last_pts_ + 1);
  input->pts = last_pts_;
  input->pict_type = keyframe ? AV_PICTURE_TYPE_I : AV_PICTURE_TYPE_NONE;
  check(avcodec_send_frame(context_, input), "encode");

  std::vector<Bytes> units;

  while (avcodec_receive_packet(context_, packet_) == 0) {
    const auto* first = reinterpret_cast<const std::byte*>(packet_->data);
    units.emplace_back(first, first + packet_->size);
    av_packet_unref(packet_);
  }

  return units;
}

AudioEncoder::AudioEncoder(std::int64_t bitrate) {
  const AVCodec* codec = avcodec_find_encoder_by_name("libopus");

  if (codec == nullptr) {
    throw std::runtime_error("this FFmpeg has no libopus encoder");
  }

  context_ = avcodec_alloc_context3(codec);
  context_->sample_rate = kAudioRate;
  av_channel_layout_default(&context_->ch_layout, kStereo);
  context_->sample_fmt = AV_SAMPLE_FMT_FLT;
  context_->bit_rate = bitrate;
  context_->time_base = {1, kAudioRate};

  // CELT-only low delay suits system audio (music, games) and shaves the SILK lookahead.
  AVDictionary* options = nullptr;
  av_dict_set(&options, "application", "lowdelay", 0);
  av_dict_set(&options, "frame_duration", "10", 0);
  const int opened = avcodec_open2(context_, codec, &options);
  av_dict_free(&options);
  check(opened, "Opus encoder");

  frame_ = av_frame_alloc();
  frame_->format = AV_SAMPLE_FMT_FLT;
  frame_->nb_samples = context_->frame_size;
  check(av_channel_layout_copy(&frame_->ch_layout, &context_->ch_layout), "Opus frame");
  check(av_frame_get_buffer(frame_, 0), "Opus frame");
  packet_ = av_packet_alloc();
}

AudioEncoder::~AudioEncoder() {
  av_packet_free(&packet_);
  av_frame_free(&frame_);
  avcodec_free_context(&context_);
}

std::size_t AudioEncoder::frame_samples() const {
  return static_cast<std::size_t>(context_->frame_size) * kStereo;
}

std::vector<Bytes> AudioEncoder::encode(std::span<const float> samples) {
  check(av_frame_make_writable(frame_), "Opus frame");
  std::copy(samples.begin(), samples.end(), reinterpret_cast<float*>(frame_->data[0]));
  frame_->pts = pts_;
  pts_ += context_->frame_size;
  check(avcodec_send_frame(context_, frame_), "Opus encode");

  std::vector<Bytes> packets;

  while (avcodec_receive_packet(context_, packet_) == 0) {
    const auto* first = reinterpret_cast<const std::byte*>(packet_->data);
    packets.emplace_back(first, first + packet_->size);
    av_packet_unref(packet_);
  }

  return packets;
}

}  // namespace stream_lan::media
