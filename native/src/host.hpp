#pragma once

#include <atomic>
#include <csignal>
#include <map>
#include <memory>
#include <mutex>
#include <stop_token>
#include <string>
#include <vector>

#include "media/samples.hpp"
#include "signaling/messages.hpp"
#include "webrtc/viewer_link.hpp"

namespace rtc {
class WebSocket;
}

namespace stream_lan {

struct HostOptions {
  std::string server_url;
  signaling::Profile profile;
  std::vector<media::VideoFrame> video;
  std::vector<media::Bytes> audio;
};

// Joins the signaling server as a room host and streams to every viewer that joins,
// the native counterpart of web/apps/web/src/realtime/host-broadcast.ts.
class Host {
 public:
  explicit Host(HostOptions options);
  ~Host();
  Host(const Host&) = delete;
  Host& operator=(const Host&) = delete;

  // Blocks until `stop` turns nonzero or the server goes away; returns the exit code.
  int run(const volatile std::sig_atomic_t& stop);

 private:
  void on_message(const std::string& raw);
  void handle(const signaling::ServerMessage& message);
  void open_viewer(const std::string& peer_id);
  void close_viewer(const std::string& peer_id);
  void close_all();
  std::vector<std::shared_ptr<webrtc::ViewerLink>> viewers();
  void send(const std::string& frame);
  void video_loop(const std::stop_token& stop);
  void audio_loop(const std::stop_token& stop);

  HostOptions options_;
  std::shared_ptr<rtc::WebSocket> socket_;
  std::mutex mutex_;
  std::map<std::string, std::shared_ptr<webrtc::ViewerLink>> viewers_;
  std::atomic<bool> closed_{false};
  std::atomic<bool> failed_{false};
};

}  // namespace stream_lan
