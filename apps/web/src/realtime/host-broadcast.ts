import type { ServerMessage } from "@stream-lan/shared";

import {
  closeViewers,
  ignore,
  initialBroadcast,
  openViewer,
  peerStates,
  replaceTracks,
  retune,
} from "./host-viewers.ts";
import type { BroadcastState, Outgoing, Viewer } from "./host-viewers.ts";
import {
  CaptureError,
  applyMode,
  audioOf,
  captureDisplay,
  captureSystemAudio,
  captureWarnings,
  stopAll,
  videoWarnings,
} from "./media/capture.ts";
import type { ShareMode } from "./media/capture.ts";
import { encodingFor, videoConstraints } from "./media/tuning.ts";
import type { Quality } from "./media/tuning.ts";
import type { SignalingClient } from "./signaling.ts";
import { streamStateToAnnounce } from "./stream-state.ts";

export type { BroadcastState } from "./host-viewers.ts";

const UNEXPECTED = "Something went wrong with the capture.";

const QUALITY_REFUSED =
  "This browser could not change the running capture. The new quality applies the next time you share.";

/** The host side of the mesh: one capture, one RTCPeerConnection per viewer. */
export class HostBroadcast {
  #state = initialBroadcast;
  readonly #listeners = new Set<() => void>();
  readonly #viewers = new Map<string, Viewer>();
  readonly #signaling: SignalingClient;
  #video: MediaStreamTrack | undefined;
  #audio: MediaStreamTrack | undefined;
  #addingAudio = false;
  // Bumped on every new capture, stop, or audio removal so an in-flight audio
  // request only attaches to the share it was asked for.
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

  /** Attaches the managed `stream-lan` virtual system-audio source without touching physical mics. */
  addSystemAudio() {
    this.#addSystemAudio().catch(ignore);
  }

  /** Stops the added virtual system-audio track while keeping screen sharing live. */
  removeSystemAudio() {
    if (this.#state.audio !== "system") {
      return;
    }

    this.#generation += 1;
    this.#audio?.stop();
    this.#audio = undefined;
    replaceTracks(this.#viewers.values(), this.#outgoing());
    this.#update({
      audio: "none",
      error: undefined,
      warnings: videoWarnings(this.#video),
    });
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

  #outgoing(): Outgoing {
    return {
      audio: this.#audio,
      mode: this.#state.mode,
      target: encodingFor(this.#state.quality),
      video: this.#video,
    };
  }

  // ponytail: "Capturing" is read only on a capture or setting change, so a resized
  // window shows its old size until then; polling getSettings() would keep it live.
  #tune() {
    retune(this.#viewers.values(), this.#outgoing());
    this.#update({ captured: this.#video?.getSettings() });
  }

  #attachSystemAudio(track: MediaStreamTrack) {
    this.#audio?.stop();
    this.#audio = track;
    track.addEventListener("ended", () => {
      if (this.#audio === track) {
        this.removeSystemAudio();
      }
    });
    replaceTracks(this.#viewers.values(), this.#outgoing());
    this.#update({
      audio: "system",
      error: undefined,
      warnings: [],
    });
  }

  async #addSystemAudio() {
    if (this.#addingAudio || this.#state.phase !== "sharing") {
      return;
    }

    const roomId = this.#signaling.getSnapshot().room?.id;
    const generation = this.#generation;
    this.#addingAudio = true;
    this.#update({ audioPending: true, error: undefined });

    try {
      const track = await captureSystemAudio();

      // Audio only rides along the share it was asked for.
      if (!this.#hosting(roomId) || generation !== this.#generation) {
        stopAll([track]);

        return;
      }

      this.#attachSystemAudio(track);
    } catch (error) {
      if (this.#hosting(roomId) && generation === this.#generation) {
        this.#update({
          error: error instanceof CaptureError ? error.message : UNEXPECTED,
        });
      }
    } finally {
      this.#addingAudio = false;
      this.#update({ audioPending: false });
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
    const keepSystem = audio === undefined && this.#state.audio === "system";

    this.#video?.stop();
    this.#video = video;
    // The browser's own "Stop sharing" button ends the track without telling the page.
    video?.addEventListener("ended", () => {
      if (this.#video === video) {
        this.stop();
      }
    });

    if (!keepSystem) {
      this.#audio?.stop();
      this.#audio = audio;
    }

    replaceTracks(this.#viewers.values(), this.#outgoing());
    this.#signaling.setStreamState("sharing");
    this.#update({
      audio: audioOf(keepSystem, audio),
      phase: "sharing",
      warnings: keepSystem ? [] : captureWarnings(stream),
    });
    this.#tune();
  }

  #handle(message: ServerMessage) {
    if (message.type === "room-joined" && message.role === "host") {
      this.#rejoined(message.room.viewers.map((peer) => peer.peerId));

      const fix = streamStateToAnnounce(
        message.room.streamState,
        this.#video !== undefined
      );

      if (fix !== undefined) {
        this.#signaling.setStreamState(fix);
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
    closeViewers(this.#viewers);

    for (const peerId of viewerIds) {
      this.#open(peerId);
    }

    this.#refreshPeers();
  }

  #followRoom() {
    const { role } = this.#signaling.getSnapshot();

    const active =
      this.#viewers.size > 0 ||
      this.#video !== undefined ||
      this.#audio !== undefined;

    if (role !== "host" && active) {
      this.#release();
      closeViewers(this.#viewers);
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

    this.#viewers.set(
      peerId,
      openViewer(this.#signaling, peerId, {
        onChange: () => {
          this.#refreshPeers();
        },
        outgoing: this.#outgoing(),
      })
    );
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
    this.#update({ peers: peerStates(this.#viewers) });
  }

  #update(patch: Partial<BroadcastState>) {
    this.#state = { ...this.#state, ...patch };

    for (const listener of this.#listeners) {
      listener();
    }
  }
}
