import type { ServerMessage } from "@stream-lan/shared";

import type { Notifier } from "../../rooms/ports.ts";

export interface Connection {
  send: (message: ServerMessage) => void;
  close: () => void;
}

/** Which socket currently speaks for each clientId. The outbound side of the WebSocket adapter. */
export class SocketDirectory implements Notifier {
  readonly #connections = new Map<string, Connection>();

  send(clientId: string, message: ServerMessage) {
    this.#connections.get(clientId)?.send(message);
  }

  current(clientId: string): Connection | undefined {
    return this.#connections.get(clientId);
  }

  attach(clientId: string, connection: Connection) {
    this.#connections.set(clientId, connection);
  }

  /** Forgets the socket only if it is still the current one, so a stale close is a no-op. */
  detach(clientId: string, connection: Connection): boolean {
    if (this.#connections.get(clientId) !== connection) {
      return false;
    }

    this.#connections.delete(clientId);

    return true;
  }
}
