#pragma once

#include <windows.h>

#include <wrl/client.h>

#include <format>
#include <stdexcept>
#include <string>

namespace stream_lan::platform {

using Microsoft::WRL::ComPtr;

inline void check(HRESULT result, const char* what) {
  if (FAILED(result)) {
    throw std::runtime_error(
        std::format("{} failed (HRESULT 0x{:08X})", what, static_cast<unsigned long>(result)));
  }
}

// COM stays initialized on the calling thread for as long as this lives.
class ComApartment {
 public:
  ComApartment() { check(CoInitializeEx(nullptr, COINIT_MULTITHREADED), "COM"); }
  ~ComApartment() { CoUninitialize(); }
  ComApartment(const ComApartment&) = delete;
  ComApartment& operator=(const ComApartment&) = delete;
};

}  // namespace stream_lan::platform
