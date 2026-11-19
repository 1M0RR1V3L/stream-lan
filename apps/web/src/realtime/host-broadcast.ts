import type { ServerMessage } from "@stream-lan/shared";

import {
  CaptureError,
  applyMode,
  audioInputs,
  captureAudioInput,
  captureDisplay,
  captureWarnings,
} from "./media/capture.ts";
import type { CaptureWarning, ShareMode } from "./media/capture.ts";
import {
  MAX_BITRATE_BPS,
  MAX_FRAMERATE,
  preferH264,
  tuneVideoSender,
} from "./media/tuning.ts";
import { PeerLink } from "./peer-link.ts";
import type { SignalingClient } from "./signaling.ts";

export interface BroadcastState {
  phase: "idle" | "picking" | "sharing";
  mode: ShareMode;
  error: string | undefined;
  warnings: CaptureWarning[];
  /** Where the viewers' audio comes from: the capture itself, or an added input. */
  audio: "none" | "capture" | "input";
  inputs: MediaDeviceInfo[];
  inputId: string | undefined;
  peers: Record<string, RTCPeerConnectionState>;
}

const initialBroadcast: BroadcastState = {
  audio: "none",
  error: undefined,
  inputId: undefined,
  inputs: [],
  mode: "game",
  peers: {},
  phase: "idle",
  warnings: [],
};

interface Viewer {
  link: PeerLink;
  video: RTCRtpSender;
  audio: RTCRtpSender;
}

const UNEXPECTED = "Something went wrong with the capture.";

function audioOf(
  keepInput: boolean,
  captured: MediaStreamTrack | undefined
): BroadcastState["audio"] {
  if (keepInput) {
    return "input";
  }

  return captured === undefined ? "none" : "capture";
}

function ignore() {
  // A sender whose connection already closed has nothing left to update.
}

/** The host side of the mesh: one capture, one RTCPeerConnection per viewer. */
export class HostBroadcast {
  #state = initialBroadcast;
  readonly #listeners = new Set<() => void>();
  readonly #viewers = new Map<string, Viewer>();
  readonly #signaling: SignalingClient;
  #video: MediaStreamTrack | undefined;
  #audio: MediaStreamTrack | undefined;

  constructor(signaling: SignalingClient) {
    this.#signaling = signaling;
    signaling.onMessage((message) => {
      this.#handle(message);
    });
    signaling.subscribe(() => {
      this.#followRoom();
    });
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.#state;

  /** Opens the browser picker. While sharing, the pick replaces the source for everyone. */
  share() {
    this.#share().catch(ignore);
  }

  /** Sends a microphone-like input (the Linux virtual microphone) as the stream's audio. */
  addAudioInput(deviceId?: string) {
    this.#addAudioInput(deviceId).catch(ignore);
  }

  async #share() {
    const sharing = this.#video !== undefined;
    this.#update({ error: undefined, phase: "picking" });

    try {
      this.#useCapture(await captureDisplay(this.#state.mode));
    } catch (error) {
      this.#update({
        error: error instanceof CaptureError ? error.message : UNEXPECTED,
        phase: sharing ? "sharing" : "idle",
      });
    }
  }

  stop() {
    const wasSharing = this.#video !== undefined;

    this.#release();
    this.#sendTracks();
    this.#update({ audio: "none", phase: "idle", warnings: [] });

    if (wasSharing) {
      this.#signaling.setStreamState("stopped");
    }
  }

  setMode(mode: ShareMode) {
    if (this.#video !== undefined) {
      applyMode(this.#video, mode);
    }

    for (const viewer of this.#viewers.values()) {
      tuneVideoSender(viewer.video, mode).catch(ignore);
    }

    this.#update({ mode });
  }

  async #addAudioInput(deviceId: string | undefined) {
    try {
      const track = await captureAudioInput(deviceId);

      this.#audio?.stop();
      this.#audio = track;
      this.#sendTracks();
      this.#update({
        audio: "input",
        error: undefined,
        inputId: track.getSettings().deviceId,
        inputs: await audioInputs(),
        warnings: ["call-echo"],
      });
    } catch (error) {
      this.#update({
        error: error instanceof CaptureError ? error.message : UNEXPECTED,
      });
    }
  }

  connectionTo(clientId: string): RTCPeerConnection | undefined {
    return this.#viewers.get(clientId)?.link.connection;
  }

  #useCapture(stream: MediaStream) {
    const [video] = stream.getVideoTracks();
    const [audio] = stream.getAudioTracks();
    const keepInput = audio === undefined && this.#state.audio === "input";

    this.#video?.stop();
    this.#video = video;
    // The browser's own "Stop sharing" button ends the track without telling the page.
    video?.addEventListener("ended", () => {
      if (this.#video === video) {
        this.stop();
      }
    });

    if (!keepInput) {
      this.#audio?.stop();
      this.#audio = audio;
    }

    this.#sendTracks();
    this.#signaling.setStreamState("sharing");
    this.#update({
      audio: audioOf(keepInput, audio),
      phase: "sharing",
      warnings: keepInput ? ["call-echo"] : captureWarnings(stream),
    });
  }

  #handle(message: ServerMessage) {
    if (message.type === "room-joined" && message.role === "host") {
      this.#rejoined(message.room.viewers.map((peer) => peer.clientId));

      // A reloaded page lost its capture; the room must not keep saying "sharing".
      if (message.room.streamState === "sharing" && this.#video === undefined) {
        this.#signaling.setStreamState("stopped");
      }
    } else if (message.type === "peer-joined") {
      this.#open(message.peer.clientId);
    } else if (message.type === "peer-left") {
      this.#close(message.clientId);
    } else if (message.type === "signal") {
      this.#viewers.get(message.from)?.link.receive(message.data).catch(ignore);
    }
  }

  // Viewers drop their connection whenever the host drops, so every link starts over.
  #rejoined(viewerIds: string[]) {
    for (const clientId of this.#viewers.keys()) {
      this.#close(clientId);
    }

    for (const clientId of viewerIds) {
      this.#open(clientId);
    }
  }

  #followRoom() {
    const { role } = this.#signaling.getSnapshot();
    const active = this.#viewers.size > 0 || this.#video !== undefined;

    if (role !== "host" && active) {
      this.#release();
      this.#rejoined([]);
      this.#update({ ...initialBroadcast, mode: this.#state.mode });
    }
  }

  #open(clientId: string) {
    if (this.#signaling.getSnapshot().role !== "host") {
      return;
    }

    const link = new PeerLink({
      onChange: () => {
        this.#refreshPeers();
      },
      polite: false,
      send: (data) => {
        this.#signaling.signal(clientId, data);
      },
    });

    const video = link.connection.addTransceiver(this.#video ?? "video", {
      direction: "sendonly",
      sendEncodings: [
        { maxBitrate: MAX_BITRATE_BPS, maxFramerate: MAX_FRAMERATE },
      ],
    });

    const audio = link.connection.addTransceiver(this.#audio ?? "audio", {
      direction: "sendonly",
    });

    preferH264(video);
    tuneVideoSender(video.sender, this.#state.mode).catch(ignore);
    this.#viewers.set(clientId, {
      audio: audio.sender,
      link,
      video: video.sender,
    });
    this.#refreshPeers();
  }

  #close(clientId: string) {
    this.#viewers.get(clientId)?.link.close();
    this.#viewers.delete(clientId);
    this.#refreshPeers();
  }

  #release() {
    this.#video?.stop();
    this.#audio?.stop();
    this.#video = undefined;
    this.#audio = undefined;
  }

  // Swapping tracks on the existing senders keeps every viewer connected (no renegotiation).
  #sendTracks() {
    for (const viewer of this.#viewers.values()) {
      viewer.video.replaceTrack(this.#video ?? null).catch(ignore);
      viewer.audio.replaceTrack(this.#audio ?? null).catch(ignore);
    }
  }

  #refreshPeers() {
    const peers = Object.fromEntries(
      Array.from(this.#viewers, ([clientId, viewer]) => [
        clientId,
        viewer.link.state,
      ])
    );

    this.#update({ peers });
  }

  #update(patch: Partial<BroadcastState>) {
    this.#state = { ...this.#state, ...patch };

    for (const listener of this.#listeners) {
      listener();
    }
  }
}
