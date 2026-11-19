import type { ErrorCode, SignalData } from "@stream-lan/shared";

import { canSignal } from "../../rooms/domain/room.ts";
import type { Notifier, RoomRepository } from "../../rooms/ports.ts";
import type { Session } from "../../sessions/domain/session.ts";

export interface SignalDependencies {
  notifier: Notifier;
  rooms: RoomRepository;
}

/** Forwards SDP and ICE between two members of the same room. Never reads them. */
export class SignalRelay {
  readonly #rooms: RoomRepository;
  readonly #notifier: Notifier;

  constructor(dependencies: SignalDependencies) {
    this.#rooms = dependencies.rooms;
    this.#notifier = dependencies.notifier;
  }

  relay(session: Session, to: string, data: SignalData): ErrorCode | undefined {
    const room =
      session.roomId === undefined
        ? undefined
        : this.#rooms.get(session.roomId);

    if (room === undefined) {
      return "not-in-room";
    }

    if (!canSignal(room, session.clientId, to)) {
      return "peer-not-found";
    }

    this.#notifier.send(to, { data, from: session.clientId, type: "signal" });

    return undefined;
  }
}
