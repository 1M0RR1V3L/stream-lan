#pragma once

#include <string_view>

namespace stream_lan::platform {

// The one seam between the portable host and the OS: Windows and Linux each compile
// their own definition, so no #ifdef leaks into the rest of the code.
std::string_view name();

}  // namespace stream_lan::platform
