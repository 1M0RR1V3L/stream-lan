#include "random_id.hpp"

#include <openssl/rand.h>

#include <stdexcept>
#include <vector>

namespace stream_lan {

std::string random_id(std::string_view prefix, std::string_view alphabet, std::size_t length) {
  std::vector<unsigned char> random(length);

  if (RAND_bytes(random.data(), static_cast<int>(random.size())) != 1) {
    throw std::runtime_error("no secure random source for an id");
  }

  std::string id(prefix);

  for (const auto byte : random) {
    id += alphabet[byte % alphabet.size()];
  }

  return id;
}

}  // namespace stream_lan
