#pragma once

#include <cstddef>
#include <string>
#include <string_view>

namespace stream_lan {

// URL-safe, the 64 symbols nanoid uses.
inline constexpr std::string_view kIdAlphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
// Crockford base32, the invite code alphabet of web/packages/shared/src/ids.ts.
inline constexpr std::string_view kInviteAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// `prefix` plus `length` symbols from a CSPRNG. The alphabet size must divide 256, so
// every symbol is equally likely.
std::string random_id(std::string_view prefix, std::string_view alphabet, std::size_t length);

}  // namespace stream_lan
