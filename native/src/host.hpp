#pragma once

#include <atomic>
#include <chrono>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "media/h264.hpp"
#include "signaling/messages.hpp"
#include "webrtc/viewer_link.hpp"

namespace stream_lan {

// Hosts one room and fans encoded media out to every viewer, the native counterpart of
// web/apps/web/src/realtime/host-broadcast.ts. Signaling reaches it as server messages,
// from a remote server or the one this process serves itself.
class Host {
 public:
  using Send = std::function<void(const std::string&)>;

  Host() = default;
  ~Host();
  Host(const Host&) = delete;
  Host& operator=(const Host&) = delete;

  // Where the host's client frames go; empty drops them.
  void attach(Send send);
  void on_message(const std::string& raw);
  void handle(const signaling::ServerMessage& message);
  // True once the server closed the room.
  bool room_closed() const { return room_closed_; }
  void close_all();

  // Control panel state: pausing drops outgoing media while keeping capture alive.
  void set_paused(bool paused);
  bool paused() const { return paused_; }
  void request_keyframe() { keyframe_requested_ = true; }

  // The media side calls these from its capture threads.
  bool has_viewers();
  // True once per request: a viewer joined or a decoder lost the picture.
  bool take_keyframe_request() { return keyframe_requested_.exchange(false); }
  bool keyframe_pending() const { return keyframe_requested_; }
  std::chrono::steady_clock::time_point started() const { return started_; }
  void broadcast_video(const media::VideoFrame& frame, std::chrono::duration<double> at);
  void broadcast_audio(const media::Bytes& packet, std::chrono::duration<double> at);

 private:
  void relay(const signaling::Signal& signal);
  void open_viewer(const std::string& peer_id);
  void close_viewer(const std::string& peer_id);
  std::vector<std::shared_ptr<webrtc::ViewerLink>> viewers();
  void send(const std::string& frame);

  const std::chrono::steady_clock::time_point started_ = std::chrono::steady_clock::now();
  std::mutex send_mutex_;
  Send send_;
  std::mutex mutex_;
  std::map<std::string, std::shared_ptr<webrtc::ViewerLink>> viewers_;
  std::atomic<bool> keyframe_requested_{true};
  std::atomic<bool> paused_{false};
  std::atomic<bool> room_closed_{false};
};

}  // namespace stream_lan
