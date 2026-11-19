import { parseClientMessage } from "@stream-lan/shared";
import type { ClientMessage, ErrorCode } from "@stream-lan/shared";

import type { RoomService } from "../../rooms/application/room-service.ts";
import type { SessionService } from "../../sessions/application/session-service.ts";
import type { Session } from "../../sessions/domain/session.ts";
import type { SignalRelay } from "../../signaling/application/signal-relay.ts";
import { sendError } from "./error-messages.ts";
import type { Connection, SocketDirectory } from "./socket-directory.ts";

export interface GatewayServices {
  directory: SocketDirectory;
  sessions: SessionService;
  rooms: RoomService;
  signals: SignalRelay;
}

/** What one socket can do: hand over frames, and report that it closed. */
export interface Channel {
  receive: (raw: string) => void;
  close: () => void;
}

type RoomMessage = Exclude<ClientMessage, { type: "hello" }>;

/** The inbound side of the WebSocket adapter: frames in, use cases out. */
export class Gateway {
  readonly #services: GatewayServices;

  constructor(services: GatewayServices) {
    this.#services = services;
  }

  open(connection: Connection): Channel {
    let clientId: string | undefined;

    return {
      close: () => {
        if (clientId !== undefined) {
          this.#release(clientId, connection);
        }
      },
      receive: (raw) => {
        const message = parseClientMessage(raw);

        if (message === undefined) {
          sendError(connection, "invalid-message");

          return;
        }

        if (message.type === "hello") {
          // A socket that switches identity must not leave the old one behind in a room.
          if (clientId !== undefined && clientId !== message.clientId) {
            this.#release(clientId, connection);
          }

          clientId = this.#hello(connection, message);

          return;
        }

        const error = this.#handle(clientId, connection, message);

        if (error !== undefined) {
          sendError(connection, error);
        }
      },
    };
  }

  // A reconnecting browser often says hello before the server notices its old socket
  // died, so the newest socket for a clientId wins and the old one is let go first.
  #hello(
    connection: Connection,
    message: Extract<ClientMessage, { type: "hello" }>
  ): string {
    const { directory, sessions } = this.#services;
    const previous = directory.current(message.clientId);

    if (previous !== undefined && previous !== connection) {
      this.#release(message.clientId, previous);
      previous.close();
    }

    directory.attach(message.clientId, connection);
    const session = sessions.hello(message.clientId, message.profile);
    connection.send({ peerId: session.peerId, type: "welcome" });

    return message.clientId;
  }

  #handle(
    clientId: string | undefined,
    connection: Connection,
    message: RoomMessage
  ): ErrorCode | undefined {
    const { directory, sessions } = this.#services;

    const session =
      clientId !== undefined && directory.current(clientId) === connection
        ? sessions.get(clientId)
        : undefined;

    return session === undefined
      ? "hello-required"
      : this.#dispatch(session, message);
  }

  #dispatch(session: Session, message: RoomMessage): ErrorCode | undefined {
    const { rooms, signals } = this.#services;

    switch (message.type) {
      case "list-rooms": {
        rooms.list(session);

        return undefined;
      }

      case "create-room": {
        return rooms.create(session, message);
      }

      case "join-room": {
        return rooms.join(session, message.inviteCode, message.password);
      }

      case "leave-room": {
        return rooms.leave(session);
      }

      case "resume-host": {
        return rooms.resumeHost(session, message.roomId, message.hostToken);
      }

      case "stream-state": {
        return rooms.setStreamState(session, message.state);
      }

      case "kick-peer": {
        return rooms.kick(session, message.peerId);
      }

      case "signal": {
        return signals.relay(session, message.to, message.data);
      }

      default: {
        return "invalid-message";
      }
    }
  }

  /** The socket is gone. Only the current socket for a clientId may end its session. */
  #release(clientId: string, connection: Connection) {
    const { directory, sessions, rooms } = this.#services;

    if (!directory.detach(clientId, connection)) {
      return;
    }

    const session = sessions.get(clientId);

    if (session !== undefined) {
      rooms.disconnect(session);
      sessions.forget(clientId);
    }
  }
}
