#pragma once

#include <string_view>

namespace stream_lan::server {

// True when `remote_addr` is a loopback address (`127.0.0.1`, `::1`, or `::ffff:127.0.0.1`).
bool is_loopback_address(std::string_view remote_addr);

// Returns the `token` query parameter value from `query_string` (without leading `?`), or empty.
std::string_view query_token(std::string_view query_string);

// True when `remote_addr` is loopback and either `header_token` or the `token` query
// parameter matches `expected_token`.
bool is_control_authorized(std::string_view remote_addr, std::string_view query_string,
                           std::string_view header_token, std::string_view expected_token);

}  // namespace stream_lan::server
