cmake_minimum_required(VERSION 3.28)

project(stream_lan_host VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT WIN32 AND NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(FATAL_ERROR "stream-lan-host targets Windows and Linux only (DECISIONS.md section 2).")
endif()

add_executable(stream-lan-host src/main.cpp)

# Each OS gets its own capture and encode backends; the rest of the host only sees
# the interfaces in src/platform/platform.hpp.
if(WIN32)
  target_sources(stream-lan-host PRIVATE src/platform/windows/platform.cpp)
  # Keeps <windows.h> from defining min/max macros and pulling in rarely used headers.
  target_compile_definitions(stream-lan-host PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
else()
  target_sources(stream-lan-host PRIVATE src/platform/linux/platform.cpp)
endif()

target_include_directories(stream-lan-host PRIVATE src)

# Warnings fail the build, as they do in the web workspace.
if(MSVC)
  target_compile_options(stream-lan-host PRIVATE /W4 /WX /permissive- /utf-8)
else()
  target_compile_options(stream-lan-host PRIVATE -Wall -Wextra -Wpedantic -Wconversion -Werror)
endif()
