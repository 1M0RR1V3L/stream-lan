#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <vector>

namespace stream_lan::media {

using Bytes = std::vector<std::byte>;

// NAL unit types of every unit in an Annex B access unit (00 00 01 or 00 00 00 01
// start codes), the layout FFmpeg's H.264 encoders emit.
std::vector<std::uint8_t> nal_types(std::span<const std::byte> access_unit);

struct VideoFrame {
  Bytes data;
  // An IDR picture: where a new viewer's decoder can start.
  bool keyframe;
};

// Empty when the bytes hold no NAL unit at all.
std::optional<VideoFrame> video_frame(Bytes access_unit);

}  // namespace stream_lan::media
