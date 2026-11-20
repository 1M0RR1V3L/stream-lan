import type { SignalData } from "@stream-lan/shared";

import { unmaskHostCandidate } from "./ice";

export interface PeerLinkOptions {
  /** Sends SDP or ICE to the other end through the signaling server. */
  send: (data: SignalData) => void;
  /** The polite side yields on an offer collision; the host is never polite. */
  polite: boolean;
  onChange: () => void;
  /** Set on the viewer: the page's hostname, used in place of the host's mDNS names. */
  hostAddress?: string;
}

function toSignal(candidate: RTCIceCandidate): SignalData {
  return {
    candidate: {
      candidate: candidate.candidate,
      sdpMLineIndex: candidate.sdpMLineIndex,
      sdpMid: candidate.sdpMid,
      usernameFragment: candidate.usernameFragment,
    },
    kind: "candidate",
  };
}

/**
 * One RTCPeerConnection with the other end, negotiated with the Perfect Negotiation
 * pattern (MDN). The host makes every offer, so a collision only happens after an ICE
 * restart from the viewer side, and the pattern settles it.
 */
export class PeerLink {
  readonly connection = new RTCPeerConnection();
  readonly #options: PeerLinkOptions;
  #makingOffer = false;
  #ignoreOffer = false;

  constructor(options: PeerLinkOptions) {
    this.#options = options;
    const { connection } = this;

    connection.addEventListener("negotiationneeded", () => {
      this.#offer().catch(() => {
        this.#options.onChange();
      });
    });
    connection.addEventListener("icecandidate", (event) => {
      if (event.candidate !== null) {
        this.#options.send(toSignal(event.candidate));
      }
    });
    connection.addEventListener("connectionstatechange", () => {
      // A network change or sleep breaks the path; a new ICE round finds the new one.
      if (connection.connectionState === "failed" && !options.polite) {
        connection.restartIce();
      }

      this.#options.onChange();
    });
  }

  get state(): RTCPeerConnectionState {
    return this.connection.connectionState;
  }

  async receive(data: SignalData) {
    if (data.kind === "candidate") {
      await this.#addCandidate(data.candidate);

      return;
    }

    const { connection } = this;

    const collision =
      data.description.type === "offer" &&
      (this.#makingOffer || connection.signalingState !== "stable");

    this.#ignoreOffer = !this.#options.polite && collision;

    if (this.#ignoreOffer) {
      return;
    }

    await connection.setRemoteDescription(data.description);

    if (data.description.type === "offer") {
      await connection.setLocalDescription();
      this.#sendDescription();
    }
  }

  close() {
    this.connection.close();
  }

  async #offer() {
    try {
      this.#makingOffer = true;
      await this.connection.setLocalDescription();
      this.#sendDescription();
    } finally {
      this.#makingOffer = false;
    }
  }

  #sendDescription() {
    const description = this.connection.localDescription;

    if (description !== null) {
      this.#options.send({
        description: { sdp: description.sdp, type: description.type },
        kind: "description",
      });
    }
  }

  async #addCandidate(candidate: RTCIceCandidateInit) {
    const unmasked = this.#unmasked(candidate);

    try {
      // The variant goes first so a browser that rejects the mDNS name still gets it.
      if (unmasked !== undefined) {
        await this.connection.addIceCandidate(unmasked);
      }

      await this.connection.addIceCandidate(candidate);
    } catch (error) {
      // Candidates for an offer this side chose to ignore are expected to fail.
      if (!this.#ignoreOffer) {
        throw error;
      }
    }
  }

  #unmasked(candidate: RTCIceCandidateInit): RTCIceCandidateInit | undefined {
    const { hostAddress } = this.#options;

    if (hostAddress === undefined || candidate.candidate === undefined) {
      return undefined;
    }

    const unmasked = unmaskHostCandidate(candidate.candidate, hostAddress);

    return unmasked === undefined
      ? undefined
      : { ...candidate, candidate: unmasked };
  }
}
