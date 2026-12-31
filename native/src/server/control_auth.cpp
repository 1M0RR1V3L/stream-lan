#include "server/control_auth.hpp"

#include <cstddef>

namespace stream_lan::server {

namespace {

bool constant_time_equal(std::string_view a, std::string_view b) {
  if (a.size() != b.size()) {
    return false;
  }

  unsigned char diff = 0;

  for (std::size_t i = 0; i < a.size(); ++i) {
    diff |= static_cast<unsigned char>(static_cast<unsigned char>(a[i]) ^
                                       static_cast<unsigned char>(b[i]));
  }

  return diff == 0;
}

}  // namespace

bool is_loopback_address(std::string_view remote_addr) {
  return remote_addr == "127.0.0.1" || remote_addr == "::1" || remote_addr == "::ffff:127.0.0.1";
}

std::string_view query_token(std::string_view query_string) {
  std::size_t pos = 0;

  while (pos <= query_string.size()) {
    const std::size_t amp = query_string.find('&', pos);
    const std::size_t len = amp == std::string_view::npos ? query_string.size() - pos : amp - pos;
    const std::string_view pair = query_string.substr(pos, len);

    if (pair.starts_with("token=")) {
      return pair.substr(6);
    }

    if (amp == std::string_view::npos) {
      break;
    }

    pos = amp + 1;
  }

  return {};
}

bool is_control_authorized(std::string_view remote_addr, std::string_view query_string,
                           std::string_view header_token, std::string_view expected_token) {
  if (expected_token.empty() || !is_loopback_address(remote_addr)) {
    return false;
  }

  const std::string_view provided =
      !header_token.empty() ? header_token : query_token(query_string);

  if (provided.empty()) {
    return false;
  }

  return constant_time_equal(provided, expected_token);
}

}  // namespace stream_lan::server
