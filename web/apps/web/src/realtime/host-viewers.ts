import type { ShareMode } from "./media/capture.ts";
import { preferH264, tuneVideoSender } from "./media/tuning.ts";
import type { VideoEncoding } from "./media/tuning.ts";
import type { PeerLink } from "./peer-link.ts";

export interface Viewer {
  link: PeerLink;
  video: RTCRtpSender;
  audio: RTCRtpSender;
}

export interface Outgoing {
  video: MediaStreamTrack | undefined;
  audio: MediaStreamTrack | undefined;
  mode: ShareMode;
  target: VideoEncoding;
}

export function ignore() {
  // A sender whose connection already closed has nothing left to update.
}

/** Send-only video and audio toward one viewer, H.264 first, at the current ceilings. */
export function addSenders(link: PeerLink, outgoing: Outgoing): Viewer {
  const video = link.connection.addTransceiver(outgoing.video ?? "video", {
    direction: "sendonly",
    sendEncodings: [outgoing.target],
  });

  const audio = link.connection.addTransceiver(outgoing.audio ?? "audio", {
    direction: "sendonly",
  });

  preferH264(video);
  tuneVideoSender(video.sender, outgoing.mode, outgoing.target).catch(ignore);

  return { audio: audio.sender, link, video: video.sender };
}

// Swapping tracks on the existing senders keeps every viewer connected (no renegotiation).
export function replaceTracks(viewers: Iterable<Viewer>, outgoing: Outgoing) {
  for (const viewer of viewers) {
    viewer.video.replaceTrack(outgoing.video ?? null).catch(ignore);
    viewer.audio.replaceTrack(outgoing.audio ?? null).catch(ignore);
  }
}

export function retune(viewers: Iterable<Viewer>, outgoing: Outgoing) {
  for (const viewer of viewers) {
    tuneVideoSender(viewer.video, outgoing.mode, outgoing.target).catch(ignore);
  }
}
