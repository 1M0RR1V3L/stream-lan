cmake_minimum_required(VERSION 3.28)

# C is for libdatachannel's bundled dependencies (libjuice, libsrtp, usrsctp).
project(stream_lan_host VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT WIN32 AND NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(FATAL_ERROR "stream-lan-host targets Windows and Linux only (DECISIONS.md section 2).")
endif()

include(FetchContent)

# WebRTC, RTP packetization and the WebSocket client (DECISIONS.md section 13). Pinned by
# commit, like the CI actions, because a tag can move. TLS comes from the system OpenSSL.
set(NO_EXAMPLES ON CACHE BOOL "" FORCE)
set(NO_TESTS ON CACHE BOOL "" FORCE)
FetchContent_Declare(
  libdatachannel
  GIT_REPOSITORY https://github.com/paullouisageneau/libdatachannel.git
  GIT_TAG 6b1e2e620f1e37f0eafeee702eaea0043cb305fd # v0.24.6
  GIT_SUBMODULES deps/libjuice deps/libsrtp deps/usrsctp deps/plog
  EXCLUDE_FROM_ALL
  SYSTEM)

FetchContent_Declare(
  nlohmann_json
  URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
  URL_HASH SHA256=42f6e95cad6ec532fd372391373363b62a14af6d771056dbfc86160e6dfff7aa
  EXCLUDE_FROM_ALL
  SYSTEM)

FetchContent_MakeAvailable(libdatachannel nlohmann_json)
# libdatachannel finds OpenSSL in its own scope; the host needs it too, for the client id.
find_package(OpenSSL REQUIRED)

# Warnings fail the build, as they do in the web workspace.
function(stream_lan_warnings target)
  if(MSVC)
    target_compile_options(${target} PRIVATE /W4 /WX /permissive- /utf-8)
  else()
    target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -Wconversion -Werror)
  endif()
endfunction()

# Pure code with no network or OS calls, shared by the host and the tests.
add_library(stream-lan-core STATIC src/signaling/messages.cpp src/media/samples.cpp)
target_include_directories(stream-lan-core PUBLIC src)
target_link_libraries(stream-lan-core PUBLIC nlohmann_json::nlohmann_json)
stream_lan_warnings(stream-lan-core)

add_executable(stream-lan-host src/main.cpp src/host.cpp src/webrtc/viewer_link.cpp)
target_link_libraries(stream-lan-host PRIVATE stream-lan-core datachannel-static OpenSSL::Crypto)
# ponytail: the first milestone streams libdatachannel's pre-encoded samples from the fetched
# source tree, so this binary only runs on the machine that built it; real capture replaces it.
target_compile_definitions(stream-lan-host PRIVATE
  STREAM_LAN_SAMPLES_DIR="${libdatachannel_SOURCE_DIR}/examples/streamer/samples")
stream_lan_warnings(stream-lan-host)

# Each OS gets its own capture and encode backends; the rest of the host only sees
# the interfaces in src/platform/platform.hpp.
if(WIN32)
  target_sources(stream-lan-host PRIVATE src/platform/windows/platform.cpp)
  # Keeps <windows.h> from defining min/max macros and pulling in rarely used headers.
  target_compile_definitions(stream-lan-host PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
else()
  target_sources(stream-lan-host PRIVATE src/platform/linux/platform.cpp)
endif()

enable_testing()
add_executable(stream-lan-tests tests/main.cpp)
target_link_libraries(stream-lan-tests PRIVATE stream-lan-core)
stream_lan_warnings(stream-lan-tests)
add_test(NAME stream-lan-tests COMMAND stream-lan-tests)
