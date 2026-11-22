import type { ClientMessage, ServerMessage } from "@stream-lan/shared";

import { createGateway } from "../../app.ts";
import type { Channel, Gateway } from "./gateway.ts";

export const GRACE_MS = 60_000;

export class FakeSocket {
  readonly inbox: ServerMessage[] = [];
  readonly channel: Channel;
  closed = false;

  constructor(gateway: Gateway) {
    this.channel = gateway.open({
      close: () => {
        this.closed = true;
      },
      send: (message) => {
        this.inbox.push(message);
      },
    });
  }

  say(message: ClientMessage) {
    this.channel.receive(JSON.stringify(message));
  }

  /** What the rest of the room calls this person, from the server's welcome. */
  get peerId(): string {
    return this.find("welcome")?.peerId ?? "";
  }

  last(): ServerMessage | undefined {
    return this.inbox.at(-1);
  }

  find<T extends ServerMessage["type"]>(type: T) {
    return this.inbox.findLast(
      (message): message is Extract<ServerMessage, { type: T }> =>
        message.type === type
    );
  }
}

/** A fresh server with the real in-memory adapters, and helpers to drive it. */
export function createWorld() {
  const gateway = createGateway({ hostGraceMs: GRACE_MS, maxViewers: 2 });

  function connect(clientId: string): FakeSocket {
    const socket = new FakeSocket(gateway);

    socket.say({
      clientId,
      profile: { color: "#3366ff", nickname: clientId.slice(4) },
      type: "hello",
    });

    return socket;
  }

  function hostRoom(
    options: { id?: string; password?: string; listed?: boolean } = {}
  ) {
    const host = connect(options.id ?? "cli_host");

    host.say({
      password: options.password,
      type: "create-room",
      visibility: options.listed === true ? "listed" : "unlisted",
    });

    const created = host.find("room-created");

    if (created === undefined) {
      throw new Error("room was not created");
    }

    return {
      host,
      hostToken: created.hostToken,
      inviteCode: created.inviteCode,
      roomId: created.roomId,
    };
  }

  return { connect, gateway, hostRoom };
}

export type World = ReturnType<typeof createWorld>;
