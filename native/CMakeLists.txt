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

# HTTP and WebSocket on one port, for the SPA and the signaling this host serves itself.
# Only the sources: the one file it needs is built below, without TLS, CGI or file serving.
FetchContent_Declare(
  civetweb
  URL https://github.com/civetweb/civetweb/archive/refs/tags/v1.16.tar.gz
  URL_HASH SHA256=f0e471c1bf4e7804a6cfb41ea9d13e7d623b2bcc7bc1e2a4dd54951a24d60285
  SOURCE_SUBDIR none
  EXCLUDE_FROM_ALL
  SYSTEM)

FetchContent_MakeAvailable(libdatachannel nlohmann_json civetweb)
find_package(Threads REQUIRED)
add_library(stream-lan-civetweb STATIC ${civetweb_SOURCE_DIR}/src/civetweb.c)
target_include_directories(stream-lan-civetweb SYSTEM PUBLIC ${civetweb_SOURCE_DIR}/include)
target_compile_definitions(stream-lan-civetweb PUBLIC USE_WEBSOCKET PRIVATE NO_SSL NO_CGI NO_FILES)
target_link_libraries(stream-lan-civetweb PUBLIC Threads::Threads $<$<BOOL:${WIN32}>:ws2_32>)

# The viewer SPA, compiled into the host. `pnpm build` writes it; without it the host
# still builds and answers every page with how to add it.
set(STREAM_LAN_WEB_DIST ${CMAKE_CURRENT_SOURCE_DIR}/../web/apps/web/dist CACHE PATH
  "Built viewer SPA to embed")
file(GLOB_RECURSE stream_lan_web_files CONFIGURE_DEPENDS ${STREAM_LAN_WEB_DIST}/*)
add_custom_command(
  OUTPUT ${CMAKE_CURRENT_BINARY_DIR}/web_assets.cpp
  COMMAND ${CMAKE_COMMAND} -DDIST=${STREAM_LAN_WEB_DIST}
    -DOUT=${CMAKE_CURRENT_BINARY_DIR}/web_assets.cpp -P ${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed_web.cmake
  DEPENDS ${stream_lan_web_files} ${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed_web.cmake
  COMMENT "Embedding the viewer SPA")
# libdatachannel finds OpenSSL in its own scope; the host needs it too, for the client id.
find_package(OpenSSL REQUIRED)

# FFmpeg drives every hardware encoder (NVENC, AMF, Quick Sync, VA-API, Media Foundation).
# Linux uses the distro's build, which matches its libva and GPU drivers; Windows uses a
# pinned LGPL shared build, loaded as DLLs next to the executable.
if(WIN32)
  FetchContent_Declare(
    ffmpeg
    URL https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-10-31-12-59/ffmpeg-n9.0.2-39-g7adfbe40dc-win64-lgpl-shared-9.0.zip
    URL_HASH SHA256=e907b01fa4783913151237e37df2a10fa97d99a1598a021bf59d4ae62ffed4c0)
  FetchContent_MakeAvailable(ffmpeg)
  add_library(stream-lan-ffmpeg INTERFACE)
  target_include_directories(stream-lan-ffmpeg SYSTEM INTERFACE ${ffmpeg_SOURCE_DIR}/include)
  target_link_libraries(stream-lan-ffmpeg INTERFACE
    ${ffmpeg_SOURCE_DIR}/lib/avcodec.lib ${ffmpeg_SOURCE_DIR}/lib/avutil.lib
    ${ffmpeg_SOURCE_DIR}/lib/swscale.lib)
else()
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(LINUX_MEDIA REQUIRED IMPORTED_TARGET
    libavcodec libavutil libswscale libpipewire-0.3 libsystemd libva libva-drm libdrm)
endif()

# Warnings fail the build, as they do in the web workspace.
function(stream_lan_warnings target)
  if(MSVC)
    target_compile_options(${target} PRIVATE /W4 /WX /permissive- /utf-8)
  else()
    target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -Wconversion -Werror)
  endif()
endfunction()

# Pure code with no network or OS calls, shared by the host and the tests.
add_library(stream-lan-core STATIC
  src/signaling/messages.cpp src/signaling/room.cpp src/media/h264.cpp
  src/media/test_pattern.cpp src/server/control_auth.cpp)
target_include_directories(stream-lan-core PUBLIC src)
target_link_libraries(stream-lan-core PUBLIC nlohmann_json::nlohmann_json)
stream_lan_warnings(stream-lan-core)

add_executable(stream-lan-host
  src/main.cpp src/host.cpp src/pipeline.cpp src/media/encoders.cpp src/webrtc/viewer_link.cpp
  src/random_id.cpp src/remote_signaling.cpp src/server/web_server.cpp
  ${CMAKE_CURRENT_BINARY_DIR}/web_assets.cpp)
target_link_libraries(stream-lan-host PRIVATE
  stream-lan-core datachannel-static OpenSSL::Crypto stream-lan-civetweb)
stream_lan_warnings(stream-lan-host)

# Each OS gets its own capture and encode backends; the rest of the host only sees
# the interfaces in src/platform/platform.hpp.
if(WIN32)
  target_sources(stream-lan-host PRIVATE
    src/platform/windows/platform.cpp src/platform/windows/screen.cpp
    src/platform/windows/audio.cpp)
  target_link_libraries(stream-lan-host PRIVATE stream-lan-ffmpeg
    d3d11 dxgi avrt winmm ole32)
  # Keeps <windows.h> from defining min/max macros and pulling in rarely used headers.
  target_compile_definitions(stream-lan-host PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
  add_custom_command(TARGET stream-lan-host POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_directory ${ffmpeg_SOURCE_DIR}/bin $<TARGET_FILE_DIR:stream-lan-host>)
else()
  target_sources(stream-lan-host PRIVATE
    src/platform/linux/platform.cpp src/platform/linux/portal.cpp src/platform/linux/spa_params.c
    src/platform/linux/screen.cpp src/platform/linux/audio.cpp src/platform/linux/kms.cpp
    src/platform/linux/va_import.cpp)
  target_link_libraries(stream-lan-host PRIVATE PkgConfig::LINUX_MEDIA)
endif()

enable_testing()
add_executable(stream-lan-tests tests/main.cpp)
target_link_libraries(stream-lan-tests PRIVATE stream-lan-core)
stream_lan_warnings(stream-lan-tests)
add_test(NAME stream-lan-tests COMMAND stream-lan-tests)
