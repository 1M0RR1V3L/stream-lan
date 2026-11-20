#pragma once

#include <span>
#include <string_view>

namespace stream_lan::server {

struct WebAsset {
  std::string_view path;
  std::span<const unsigned char> bytes;
};

// The viewer SPA (web/apps/web/dist) compiled into the binary; empty when the host was
// built before `pnpm build`.
std::span<const WebAsset> web_assets();

}  // namespace stream_lan::server
