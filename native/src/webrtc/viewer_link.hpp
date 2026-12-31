#pragma once

#include <atomic>
#include <chrono>
#include <functional>
#include <memory>

#include "media/h264.hpp"
#include "signaling/messages.hpp"

namespace rtc {
class PeerConnection;
class Track;
}  // namespace rtc

namespace stream_lan::webrtc {

// One send-only connection to one viewer, H.264 and Opus. The host makes every offer, as
// the browser host does (web/apps/web/src/realtime/peer-link.ts).
class ViewerLink {
 public:
  using Send = std::function<void(const signaling::SignalData&)>;

  // `on_keyframe_request` runs when the viewer's decoder asks for a fresh picture (PLI).
  ViewerLink(Send send, std::function<void()> on_keyframe_request);
  ~ViewerLink();
  ViewerLink(const ViewerLink&) = delete;
  ViewerLink& operator=(const ViewerLink&) = delete;

  void receive(const signaling::SignalData& data);

  // `at` is the stream clock; every viewer gets the same one, so their timestamps agree.
  void send_video(const media::VideoFrame& frame, std::chrono::duration<double> at);
  void send_audio(const media::Bytes& packet, std::chrono::duration<double> at);

 private:
  std::shared_ptr<rtc::PeerConnection> connection_;
  std::shared_ptr<rtc::Track> video_;
  std::shared_ptr<rtc::Track> audio_;
  // A decoder can only start on a keyframe, so a new viewer skips frames until one arrives.
  std::atomic<bool> waiting_keyframe_{true};
};

}  // namespace stream_lan::webrtc
