#include "webrtc/viewer_link.hpp"

#include <iostream>
#include <rtc/rtc.hpp>
#include <string>

namespace stream_lan::webrtc {

namespace {

constexpr int kVideoPayload = 102;
constexpr int kAudioPayload = 111;
constexpr std::uint32_t kVideoSsrc = 1;
constexpr std::uint32_t kAudioSsrc = 2;
constexpr const char* kStreamId = "stream-lan";

// With BUNDLE every m-line shares one transport, so a candidate without a mid still lands.
constexpr const char* kFirstMid = "video";

std::shared_ptr<rtc::Track> add_video(rtc::PeerConnection& connection,
                                      std::function<void()> on_keyframe_request) {
  auto media = rtc::Description::Video("video", rtc::Description::Direction::SendOnly);
  media.addH264Codec(kVideoPayload);
  media.addSSRC(kVideoSsrc, "video", kStreamId, "video");
  auto track = connection.addTrack(media);

  auto config = std::make_shared<rtc::RtpPacketizationConfig>(
      kVideoSsrc, "video", static_cast<std::uint8_t>(kVideoPayload),
      rtc::H264RtpPacketizer::ClockRate);
  auto packetizer =
      std::make_shared<rtc::H264RtpPacketizer>(rtc::NalUnit::Separator::StartSequence, config);
  packetizer->addToChain(std::make_shared<rtc::RtcpSrReporter>(config));
  packetizer->addToChain(std::make_shared<rtc::RtcpNackResponder>());
  packetizer->addToChain(std::make_shared<rtc::PliHandler>(on_keyframe_request));
  track->setMediaHandler(packetizer);
  // The IDR asked for when the viewer joined left before the track opened and was dropped;
  // without a new one the picture waits for the next periodic IDR.
  track->onOpen(std::move(on_keyframe_request));

  return track;
}

std::shared_ptr<rtc::Track> add_audio(rtc::PeerConnection& connection) {
  auto media = rtc::Description::Audio("audio", rtc::Description::Direction::SendOnly);
  media.addOpusCodec(kAudioPayload);
  media.addSSRC(kAudioSsrc, "audio", kStreamId, "audio");
  auto track = connection.addTrack(media);

  auto config = std::make_shared<rtc::RtpPacketizationConfig>(
      kAudioSsrc, "audio", static_cast<std::uint8_t>(kAudioPayload),
      rtc::OpusRtpPacketizer::DefaultClockRate);
  auto packetizer = std::make_shared<rtc::OpusRtpPacketizer>(config);
  packetizer->addToChain(std::make_shared<rtc::RtcpSrReporter>(config));
  packetizer->addToChain(std::make_shared<rtc::RtcpNackResponder>());
  track->setMediaHandler(packetizer);

  return track;
}

void send_frame(rtc::Track& track, const media::Bytes& data, std::chrono::duration<double> at) {
  try {
    track.sendFrame(data.data(), data.size(), rtc::FrameInfo(at));
  } catch (const std::exception& error) {
    // A connection closing mid-send throws; the next state change removes the viewer.
    std::cerr << "send failed: " << error.what() << '\n';
  }
}

}  // namespace

ViewerLink::ViewerLink(Send send, std::function<void()> on_keyframe_request) {
  rtc::Configuration config;
  // Offers go out only after both tracks exist, in one description.
  config.disableAutoNegotiation = true;
  connection_ = std::make_shared<rtc::PeerConnection>(config);

  connection_->onLocalDescription([send](const rtc::Description& description) {
    send(signaling::Description{description.typeString(), std::string(description)});
  });
  connection_->onLocalCandidate([send](const rtc::Candidate& candidate) {
    send(signaling::Candidate{candidate.candidate(), candidate.mid()});
  });

  video_ = add_video(*connection_, std::move(on_keyframe_request));
  audio_ = add_audio(*connection_);
  connection_->setLocalDescription();
}

ViewerLink::~ViewerLink() { connection_->close(); }

void ViewerLink::receive(const signaling::SignalData& data) {
  try {
    if (const auto* description = std::get_if<signaling::Description>(&data)) {
      connection_->setRemoteDescription(rtc::Description(description->sdp, description->type));

      // The viewer only offers on an ICE restart; answering keeps the link alive.
      if (description->type == "offer") {
        connection_->setLocalDescription();
      }

      return;
    }

    const auto& candidate = std::get<signaling::Candidate>(data);

    // An empty line is the browser's end-of-candidates marker.
    if (!candidate.candidate.empty()) {
      connection_->addRemoteCandidate(
          rtc::Candidate(candidate.candidate, candidate.mid.empty() ? kFirstMid : candidate.mid));
    }
  } catch (const std::exception& error) {
    // An mDNS name that does not resolve here lands in this catch; the viewer's
    // peer-reflexive candidate still connects.
    std::cerr << "ignored signal: " << error.what() << '\n';
  }
}

void ViewerLink::send_video(const media::VideoFrame& frame, std::chrono::duration<double> at) {
  if (!video_->isOpen() || (waiting_keyframe_ && !frame.keyframe)) {
    return;
  }

  // The encoder writes SPS and PPS in front of every IDR, so the first one is enough.
  waiting_keyframe_ = false;
  send_frame(*video_, frame.data, at);
}

void ViewerLink::send_audio(const media::Bytes& packet, std::chrono::duration<double> at) {
  if (audio_->isOpen()) {
    send_frame(*audio_, packet, at);
  }
}

}  // namespace stream_lan::webrtc
