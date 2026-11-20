#pragma once

#include <atomic>
#include <chrono>
#include <csignal>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "media/h264.hpp"
#include "signaling/messages.hpp"
#include "webrtc/viewer_link.hpp"

namespace rtc {
class WebSocket;
}

namespace stream_lan {

struct HostOptions {
  std::string server_url;
  signaling::Profile profile;
};

// Joins the signaling server as a room host and fans encoded media out to every viewer,
// the native counterpart of web/apps/web/src/realtime/host-broadcast.ts.
class Host {
 public:
  explicit Host(HostOptions options);
  ~Host();
  Host(const Host&) = delete;
  Host& operator=(const Host&) = delete;

  // Blocks until `stop` turns nonzero or the server goes away; returns the exit code.
  int run(const volatile std::sig_atomic_t& stop);

  // The media side calls these from its capture threads.
  bool has_viewers();
  // True once per request: a viewer joined or a decoder lost the picture.
  bool take_keyframe_request() { return keyframe_requested_.exchange(false); }
  bool keyframe_pending() const { return keyframe_requested_; }
  std::chrono::steady_clock::time_point started() const { return started_; }
  void broadcast_video(const media::VideoFrame& frame, std::chrono::duration<double> at);
  void broadcast_audio(const media::Bytes& packet, std::chrono::duration<double> at);

 private:
  void on_message(const std::string& raw);
  void handle(const signaling::ServerMessage& message);
  void relay(const signaling::Signal& signal);
  void open_viewer(const std::string& peer_id);
  void close_viewer(const std::string& peer_id);
  void close_all();
  std::vector<std::shared_ptr<webrtc::ViewerLink>> viewers();
  void send(const std::string& frame);

  HostOptions options_;
  const std::chrono::steady_clock::time_point started_ = std::chrono::steady_clock::now();
  std::shared_ptr<rtc::WebSocket> socket_;
  std::mutex mutex_;
  std::map<std::string, std::shared_ptr<webrtc::ViewerLink>> viewers_;
  std::atomic<bool> keyframe_requested_{true};
  std::atomic<bool> closed_{false};
  std::atomic<bool> failed_{false};
};

}  // namespace stream_lan
