#include "media/samples.hpp"

#include <fstream>
#include <iterator>
#include <string>

namespace stream_lan::media {

namespace {

constexpr std::size_t kPrefix = 4;
constexpr std::uint8_t kTypeMask = 0x1F;
constexpr std::uint8_t kIdr = 5;
constexpr std::uint8_t kSps = 7;
constexpr std::uint8_t kPps = 8;

std::uint32_t read_length(std::span<const std::byte> bytes) {
  std::uint32_t length = 0;

  for (std::size_t i = 0; i < kPrefix; ++i) {
    length = (length << 8U) | std::to_integer<std::uint32_t>(bytes[i]);
  }

  return length;
}

}  // namespace

std::optional<std::vector<NalUnit>> split_nal_units(std::span<const std::byte> frame) {
  std::vector<NalUnit> units;
  std::size_t offset = 0;

  while (offset < frame.size()) {
    if (frame.size() - offset < kPrefix) {
      return std::nullopt;
    }

    const std::size_t length = read_length(frame.subspan(offset, kPrefix));
    const std::size_t body = offset + kPrefix;

    if (length == 0 || length > frame.size() - body) {
      return std::nullopt;
    }

    const auto type = static_cast<std::uint8_t>(std::to_integer<std::uint8_t>(frame[body]) & kTypeMask);
    units.push_back({offset, kPrefix + length, type});
    offset = body + length;
  }

  return units;
}

std::optional<VideoFrame> video_frame(Bytes data) {
  const auto units = split_nal_units(data);

  if (!units || units->empty()) {
    return std::nullopt;
  }

  VideoFrame frame{{}, false, {}};

  for (const auto& unit : *units) {
    frame.keyframe = frame.keyframe || unit.type == kIdr;

    if (unit.type == kSps || unit.type == kPps) {
      const auto begin = data.begin() + static_cast<std::ptrdiff_t>(unit.offset);
      frame.parameter_sets.insert(frame.parameter_sets.end(), begin,
                                  begin + static_cast<std::ptrdiff_t>(unit.size));
    }
  }

  frame.data = std::move(data);

  return frame;
}

std::vector<Bytes> load_samples(const std::filesystem::path& directory,
                                std::string_view extension) {
  std::vector<Bytes> samples;

  for (std::size_t index = 0;; ++index) {
    std::ifstream file(directory / ("sample-" + std::to_string(index) + std::string(extension)),
                       std::ios::binary);

    if (!file) {
      return samples;
    }

    const std::vector<char> raw{std::istreambuf_iterator<char>(file),
                                std::istreambuf_iterator<char>()};
    const auto* first = reinterpret_cast<const std::byte*>(raw.data());
    samples.emplace_back(first, first + raw.size());
  }
}

}  // namespace stream_lan::media
