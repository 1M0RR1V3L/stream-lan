#include "media/test_pattern.hpp"

namespace stream_lan::media {

namespace {

constexpr int kBytesPerPixel = 4;
constexpr int kBlock = 64;
constexpr std::uint64_t kSpeed = 8;

std::byte level(std::uint64_t value) { return static_cast<std::byte>(value & 0xFFU); }

}  // namespace

void paint_test_pattern(std::span<std::byte> bgrx, int width, int height, std::uint64_t tick) {
  const auto w = static_cast<std::uint64_t>(width);
  const auto block_x = (tick * kSpeed) % (w > kBlock ? w - kBlock : 1);
  const auto block_y = static_cast<std::uint64_t>(height / 2 - kBlock / 2);

  for (int y = 0; y < height; ++y) {
    const auto row = static_cast<std::uint64_t>(y);

    for (int x = 0; x < width; ++x) {
      const auto column = static_cast<std::uint64_t>(x);
      const auto offset = (row * w + column) * kBytesPerPixel;
      const bool in_block = column >= block_x && column < block_x + kBlock && row >= block_y &&
                            row < block_y + kBlock;

      bgrx[offset] = in_block ? std::byte{0xFF} : level(column + tick);
      bgrx[offset + 1] = in_block ? std::byte{0xFF} : level(row + tick);
      bgrx[offset + 2] = in_block ? std::byte{0xFF} : level(column + row);
      bgrx[offset + 3] = std::byte{0xFF};
    }
  }
}

}  // namespace stream_lan::media
