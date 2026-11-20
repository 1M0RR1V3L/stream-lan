#include "media/h264.hpp"

#include <algorithm>

namespace stream_lan::media {

namespace {

constexpr std::uint8_t kTypeMask = 0x1F;
constexpr std::uint8_t kIdr = 5;

}  // namespace

std::vector<std::uint8_t> nal_types(std::span<const std::byte> access_unit) {
  std::vector<std::uint8_t> types;
  const std::size_t size = access_unit.size();

  // The byte after each 00 00 01 is a NAL header; a 4-byte start code ends the same way.
  for (std::size_t i = 0; i + 3 < size; ++i) {
    if (access_unit[i] == std::byte{0} && access_unit[i + 1] == std::byte{0} &&
        access_unit[i + 2] == std::byte{1}) {
      types.push_back(static_cast<std::uint8_t>(std::to_integer<std::uint8_t>(access_unit[i + 3]) &
                                                kTypeMask));
      i += 2;
    }
  }

  return types;
}

std::optional<VideoFrame> video_frame(Bytes access_unit) {
  const auto types = nal_types(access_unit);

  if (types.empty()) {
    return std::nullopt;
  }

  const bool keyframe = std::find(types.begin(), types.end(), kIdr) != types.end();

  return VideoFrame{std::move(access_unit), keyframe};
}

}  // namespace stream_lan::media
