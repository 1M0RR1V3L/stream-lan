#pragma once

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <span>
#include <string_view>
#include <vector>

namespace stream_lan::media {

using Bytes = std::vector<std::byte>;

struct NalUnit {
  // Offset and size include the 4-byte length prefix, so a slice can be resent as is.
  std::size_t offset;
  std::size_t size;
  std::uint8_t type;
};

// H.264 with 4-byte big-endian length prefixes (AVCC), the layout of libdatachannel's
// samples. Empty when a length runs past the end of the frame or a unit is empty.
std::optional<std::vector<NalUnit>> split_nal_units(std::span<const std::byte> frame);

struct VideoFrame {
  Bytes data;
  bool keyframe;
  // SPS and PPS carried by this frame, with their prefixes; empty when it has none.
  Bytes parameter_sets;
};

std::optional<VideoFrame> video_frame(Bytes data);

// Reads `sample-0.<extension>`, `sample-1.<extension>`, ... until the first missing index.
std::vector<Bytes> load_samples(const std::filesystem::path& directory, std::string_view extension);

}  // namespace stream_lan::media
