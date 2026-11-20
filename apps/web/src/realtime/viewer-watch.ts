import type { ServerMessage, SignalData } from "@stream-lan/shared";

import { tuneReceiver } from "./media/tuning.ts";
import { PeerLink } from "./peer-link.ts";
import type { SignalingClient } from "./signaling.ts";

export interface WatchState {
  /** A fresh MediaStream per connection, so the player reloads when the host comes back. */
  stream: MediaStream | undefined;
  connection: RTCPeerConnectionState | undefined;
}

const initialWatch: WatchState = { connection: undefined, stream: undefined };

const RESET_ON: ReadonlySet<ServerMessage["type"]> = new Set([
  "room-joined",
  "host-reconnecting",
  "host-returned",
]);

function ignore() {
  // A description for a connection that was just replaced has nowhere to go.
}

/** The viewer side: one connection to the host, created when the host's first offer arrives. */
export class ViewerWatch {
  #state = initialWatch;
  readonly #listeners = new Set<() => void>();
  readonly #signaling: SignalingClient;
  #link: PeerLink | undefined;

  constructor(signaling: SignalingClient) {
    this.#signaling = signaling;
    signaling.onMessage((message) => {
      this.#handle(message);
    });
    signaling.subscribe(() => {
      if (
        signaling.getSnapshot().role !== "viewer" &&
        this.#link !== undefined
      ) {
        this.#reset();
      }
    });
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.#state;

  get connection(): RTCPeerConnection | undefined {
    return this.#link?.connection;
  }

  #handle(message: ServerMessage) {
    if (message.type === "signal") {
      this.#receive(message.from, message.data);
    } else if (RESET_ON.has(message.type)) {
      // The host's connections died with its socket; its next offer needs a new connection.
      this.#reset();
    }
  }

  #receive(from: string, data: SignalData) {
    const { role, room } = this.#signaling.getSnapshot();

    if (role !== "viewer" || room?.host.peerId !== from) {
      return;
    }

    this.#link ??= this.#connect(from);
    this.#link.receive(data).catch(ignore);
  }

  #connect(hostId: string): PeerLink {
    const stream = new MediaStream();

    const link = new PeerLink({
      hostAddress: location.hostname,
      onChange: () => {
        this.#update({ connection: link.state });
      },
      polite: true,
      send: (data) => {
        this.#signaling.signal(hostId, data);
      },
    });

    link.connection.addEventListener("track", (event) => {
      tuneReceiver(event.receiver);
      stream.addTrack(event.track);
      this.#update({ stream });
    });
    this.#update({ connection: link.state, stream });

    return link;
  }

  #reset() {
    this.#link?.close();
    this.#link = undefined;
    this.#update(initialWatch);
  }

  #update(patch: Partial<WatchState>) {
    this.#state = { ...this.#state, ...patch };

    for (const listener of this.#listeners) {
      listener();
    }
  }
}
