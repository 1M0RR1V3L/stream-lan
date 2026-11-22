import type { AudioKind, CaptureWarning, ShareMode } from "./media/capture.ts";
import {
  DEFAULT_QUALITY,
  preferH264,
  tuneVideoSender,
} from "./media/tuning.ts";
import type { Quality, VideoEncoding } from "./media/tuning.ts";
import { PeerLink } from "./peer-link.ts";
import type { SignalingClient } from "./signaling.ts";

export interface BroadcastState {
  phase: "idle" | "picking" | "sharing";
  mode: ShareMode;
  quality: Quality;
  /** What the browser delivers after the quality ceilings, before the encoder adapts. */
  captured: MediaTrackSettings | undefined;
  error: string | undefined;
  warnings: CaptureWarning[];
  /** Where the viewers' audio comes from: the capture itself, or the virtual system-audio device. */
  audio: AudioKind;
  audioPending: boolean;
  peers: Record<string, RTCPeerConnectionState>;
}

export const initialBroadcast: BroadcastState = {
  audio: "none",
  audioPending: false,
  captured: undefined,
  error: undefined,
  mode: "game",
  peers: {},
  phase: "idle",
  quality: DEFAULT_QUALITY,
  warnings: [],
};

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

export function openViewer(
  signaling: SignalingClient,
  peerId: string,
  options: { onChange: () => void; outgoing: Outgoing }
): Viewer {
  const link = new PeerLink({
    onChange: options.onChange,
    polite: false,
    send: (data) => {
      signaling.signal(peerId, data);
    },
  });

  return addSenders(link, options.outgoing);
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

export function peerStates(
  viewers: ReadonlyMap<string, Viewer>
): Record<string, RTCPeerConnectionState> {
  return Object.fromEntries(
    Array.from(viewers, ([peerId, viewer]) => [peerId, viewer.link.state])
  );
}

export function closeViewers(viewers: Map<string, Viewer>) {
  for (const viewer of viewers.values()) {
    viewer.link.close();
  }

  viewers.clear();
}
