#pragma once

#include <csignal>
#include <string>

#include "host.hpp"
#include "signaling/messages.hpp"

namespace stream_lan {

// Joins a separate signaling server (web/apps/server) as a room host. Blocks until `stop`
// turns nonzero or the server goes away; returns the exit code.
int run_remote(Host& host, const std::string& url, const signaling::Profile& profile,
               const volatile std::sig_atomic_t& stop);

}  // namespace stream_lan
