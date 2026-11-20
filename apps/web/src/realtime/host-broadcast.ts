import type { ServerMessage } from "@stream-lan/shared";

import { addSenders, ignore, replaceTracks, retune } from "./host-viewers.ts";
import type { Outgoing, Viewer } from "./host-viewers.ts";
import {
  CaptureError,
  applyMode,
  audioInputs,
  captureAudioInput,
  captureDisplay,
  captureWarnings,
  stopAll,
} from "./media/capture.ts";
import type { CaptureWarning, ShareMode } from "./media/capture.ts";
import {
  DEFAULT_QUALITY,
  encodingFor,
  videoConstraints,
} from "./media/tuning.ts";
import type { Quality } from "./media/tuning.ts";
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
  /** Where the viewers' audio comes from: the capture itself, or an added input. */
  audio: "none" | "capture" | "input";
  inputs: MediaDeviceInfo[];
  inputId: string | undefined;
  peers: Record<string, RTCPeerConnectionState>;
}

const initialBroadcast: BroadcastState = {
  audio: "none",
  captured: undefined,
  error: undefined,
  inputId: undefined,
  inputs: [],
  mode: "game",
  peers: {},
  phase: "idle",
  quality: DEFAULT_QUALITY,
  warnings: [],
};

const UNEXPECTED = "Something went wrong with the capture.";

const QUALITY_REFUSED =
  "This browser could not change the running capture. The new quality applies the next time you share.";

function audioOf(
  keepInput: boolean,
  captured: MediaStreamTrack | undefined
): BroadcastState["audio"] {
  if (keepInput) {
    return "input";
  }

  return captured === undefined ? "none" : "capture";
}

/** The host side of the mesh: one capture, one RTCPeerConnection per viewer. */
export class HostBroadcast {
  #state = initialBroadcast;
  readonly #listeners = new Set<() => void>();
  readonly #viewers = new Map<string, Viewer>();
  readonly #signaling: SignalingClient;
  #video: MediaStreamTrack | undefined;
  #audio: MediaStreamTrack | undefined;
  // Bumped on every new capture and every stop, so a mic prompt answered later only
  // lands in the share it was asked for.
  #generation = 0;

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
    const roomId = this.#signaling.getSnapshot().room?.id;
    this.#update({ error: undefined, phase: "picking" });

    try {
      const { quality } = this.#state;
      const stream = await captureDisplay(this.#state.mode, quality);

      // The picker can stay open while the host leaves; a late pick must not go live.
      if (this.#hosting(roomId)) {
        this.#useCapture(stream);

        // A quality picked while the picker was open only reached the old track.
        if (this.#state.quality !== quality) {
          this.#applyQuality().catch(ignore);
        }
      } else {
        stopAll(stream.getTracks());
        this.#update({ phase: "idle" });
      }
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
    replaceTracks(this.#viewers.values(), this.#outgoing());
    this.#update({
      audio: "none",
      captured: undefined,
      phase: "idle",
      warnings: [],
    });

    if (wasSharing) {
      this.#signaling.setStreamState("stopped");
    }
  }

  setMode(mode: ShareMode) {
    if (this.#video !== undefined) {
      applyMode(this.#video, mode);
    }

    this.#update({ mode });
    this.#tune();
  }

  /** New ceilings for the running capture and every viewer, without a new picker. */
  setQuality(quality: Quality) {
    this.#update({ error: undefined, quality });
    this.#applyQuality().catch(ignore);
  }

  async #applyQuality() {
    const generation = this.#generation;

    try {
      await this.#video?.applyConstraints(
        videoConstraints(this.#state.quality)
      );
      this.#tune();
    } catch {
      // A track stopped mid-call rejects too; that share is over, so stay quiet.
      if (generation === this.#generation) {
        this.#update({ error: QUALITY_REFUSED });
      }
    }
  }

  // The bitrate follows the size the capture really delivers. ponytail: read only on a
  // capture or setting change, so a window resized mid-share keeps its old budget until then.
  #outgoing(): Outgoing {
    const settings = this.#video?.getSettings() ?? {};

    return {
      audio: this.#audio,
      mode: this.#state.mode,
      target: encodingFor(settings, this.#state.quality),
      video: this.#video,
    };
  }

  #tune() {
    retune(this.#viewers.values(), this.#outgoing());
    this.#update({ captured: this.#video?.getSettings() });
  }

  async #addAudioInput(deviceId: string | undefined) {
    const roomId = this.#signaling.getSnapshot().room?.id;
    const generation = this.#generation;

    try {
      const track = await captureAudioInput(deviceId);

      // Audio only rides along the share it was asked for.
      if (!this.#hosting(roomId) || generation !== this.#generation) {
        stopAll([track]);

        return;
      }

      this.#audio?.stop();
      this.#audio = track;
      replaceTracks(this.#viewers.values(), this.#outgoing());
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

  connectionTo(peerId: string): RTCPeerConnection | undefined {
    return this.#viewers.get(peerId)?.link.connection;
  }

  #hosting(roomId: string | undefined): boolean {
    const { role, room } = this.#signaling.getSnapshot();

    return role === "host" && roomId !== undefined && room?.id === roomId;
  }

  #useCapture(stream: MediaStream) {
    this.#generation += 1;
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

    replaceTracks(this.#viewers.values(), this.#outgoing());
    this.#signaling.setStreamState("sharing");
    this.#update({
      audio: audioOf(keepInput, audio),
      phase: "sharing",
      warnings: keepInput ? ["call-echo"] : captureWarnings(stream),
    });
    this.#tune();
  }

  #handle(message: ServerMessage) {
    if (message.type === "room-joined" && message.role === "host") {
      this.#rejoined(message.room.viewers.map((peer) => peer.peerId));

      // A reloaded page lost its capture; the room must not keep saying "sharing".
      if (message.room.streamState === "sharing" && this.#video === undefined) {
        this.#signaling.setStreamState("stopped");
      }
    } else if (message.type === "peer-joined") {
      this.#open(message.peer.peerId);
    } else if (message.type === "peer-left") {
      this.#close(message.peerId);
    } else if (message.type === "signal") {
      this.#viewers.get(message.from)?.link.receive(message.data).catch(ignore);
    }
  }

  // Viewers drop their connection whenever the host drops, so every link starts over.
  #rejoined(viewerIds: string[]) {
    for (const peerId of this.#viewers.keys()) {
      this.#close(peerId);
    }

    for (const peerId of viewerIds) {
      this.#open(peerId);
    }
  }

  #followRoom() {
    const { role } = this.#signaling.getSnapshot();

    const active =
      this.#viewers.size > 0 ||
      this.#video !== undefined ||
      this.#audio !== undefined;

    if (role !== "host" && active) {
      this.#release();
      this.#rejoined([]);
      this.#update({
        ...initialBroadcast,
        mode: this.#state.mode,
        quality: this.#state.quality,
      });
    }
  }

  #open(peerId: string) {
    if (this.#signaling.getSnapshot().role !== "host") {
      return;
    }

    const link = new PeerLink({
      onChange: () => {
        this.#refreshPeers();
      },
      polite: false,
      send: (data) => {
        this.#signaling.signal(peerId, data);
      },
    });

    this.#viewers.set(peerId, addSenders(link, this.#outgoing()));
    this.#refreshPeers();
  }

  #close(peerId: string) {
    this.#viewers.get(peerId)?.link.close();
    this.#viewers.delete(peerId);
    this.#refreshPeers();
  }

  #release() {
    this.#generation += 1;
    this.#video?.stop();
    this.#audio?.stop();
    this.#video = undefined;
    this.#audio = undefined;
  }

  #refreshPeers() {
    const peers = Object.fromEntries(
      Array.from(this.#viewers, ([peerId, viewer]) => [
        peerId,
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
