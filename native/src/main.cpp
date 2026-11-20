#include <iostream>

#include "platform/platform.hpp"

int main() {
  std::cout << "stream-lan-host (" << stream_lan::platform::name() << ")\n";
  return 0;
}
