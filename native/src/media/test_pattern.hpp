#pragma once

#include <cstddef>
#include <cstdint>
#include <span>

namespace stream_lan::media {

// Paints a BGRx frame: a gradient that scrolls and a white block that sweeps across, so
// motion, dropped frames and color all show on the viewer without any capture.
void paint_test_pattern(std::span<std::byte> bgrx, int width, int height, std::uint64_t tick);

}  // namespace stream_lan::media
