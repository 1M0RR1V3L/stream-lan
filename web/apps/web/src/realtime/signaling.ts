import type {
  ClientMessage,
  ServerMessage,
  SignalData,
  StreamState,
  Visibility,
} from "@stream-lan/shared";

import {
  forgetHostGrant,
  hostGrantFor,
  rememberHostGrant,
} from "@/lib/host-grant";
import type { StoredProfile } from "@/lib/profile";

import { initialState, reduce } from "./state.ts";
import type { SignalingState } from "./state.ts";

/** The room this tab wants to be in, by the invite code in its URL. */
interface RoomEntry {
  inviteCode: string;
  message: Extract<ClientMessage, { type: "join-room" | "resume-host" }>;
}

type MessageListener = (message: ServerMessage) => void;

const MAX_BACKOFF_MS = 5000;

// After these, replaying the join on reconnect would only fail again.
const ENTRY_ERRORS = new Set([
  "room-not-found",
  "wrong-password",
  "room-full",
  "banned",
  "invalid-host-token",
]);

function isServerMessage(value: unknown): value is ServerMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}

// Same-origin server we deploy ourselves, so a shape check is enough here; the
// server is the side that validates everything it receives.
function parseServerMessage(raw: string): ServerMessage | undefined {
  try {
    const value: unknown = JSON.parse(raw);

    return isServerMessage(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** One WebSocket per tab. It reconnects on its own and puts the person back in their room. */
export class SignalingClient {
  #state: SignalingState = initialState;
  readonly #listeners = new Set<() => void>();
  readonly #messageListeners = new Set<MessageListener>();
  readonly #outbox: ClientMessage[] = [];
  #socket: WebSocket | undefined;
  #identity: StoredProfile;
  #entry: RoomEntry | undefined;
  #retries = 0;
  #reply: PromiseWithResolvers<ServerMessage> | undefined;

  constructor(identity: StoredProfile) {
    this.#identity = identity;
    this.#connect();
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.#state;

  setIdentity(identity: StoredProfile) {
    this.#identity = identity;
    this.#send(this.#hello());
  }

  listRooms() {
    this.#send({ type: "list-rooms" });
  }

  /** Resolves with the new invite code, or rejects with the server's error message. */
  async createRoom(
    visibility: Visibility,
    password: string | undefined
  ): Promise<string> {
    if (this.#state.room !== undefined) {
      this.leaveRoom();
    }

    this.#send({ password, type: "create-room", visibility });
    const reply = await this.#nextReply();

    if (reply.type !== "room-created") {
      throw new Error(
        reply.type === "error" ? reply.message : "Unexpected reply"
      );
    }

    const grant = { hostToken: reply.hostToken, roomId: reply.roomId };

    rememberHostGrant(reply.inviteCode, grant);
    this.#entry = {
      inviteCode: reply.inviteCode,
      message: { ...grant, type: "resume-host" },
    };

    return reply.inviteCode;
  }

  /** Joins as viewer, or resumes as host when this tab created the room. */
  enterRoom(inviteCode: string, password?: string) {
    // A pending entry for the same room is already on its way (or replays on reconnect).
    if (
      this.#state.room?.inviteCode === inviteCode ||
      this.#entry?.inviteCode === inviteCode
    ) {
      return;
    }

    // Also leave a room whose entry is still on its way, or the server refuses this one.
    if (this.#state.room !== undefined || this.#entry !== undefined) {
      this.leaveRoom();
    }

    const grant = hostGrantFor(inviteCode);
    this.#entry = {
      inviteCode,
      message:
        grant === undefined
          ? { inviteCode, password, type: "join-room" }
          : { ...grant, type: "resume-host" },
    };

    if (this.#state.connection === "open") {
      this.#raw(this.#entry.message);
    }
  }

  leaveRoom() {
    const inviteCode = this.#state.room?.inviteCode ?? this.#entry?.inviteCode;

    if (inviteCode !== undefined) {
      forgetHostGrant(inviteCode);
    }

    // Never queued: a dropped socket already took this tab out of the room, and a
    // queued leave would land after the next join and take it out of that one.
    if (inviteCode !== undefined && this.#state.connection === "open") {
      this.#raw({ type: "leave-room" });
    }

    this.#entry = undefined;
    this.#update({ ...this.#state, role: undefined, room: undefined });
  }

  kick(peerId: string) {
    this.#send({ peerId, type: "kick-peer" });
  }

  setStreamState(state: Exclude<StreamState, "idle">) {
    this.#send({ state, type: "stream-state" });
  }

  signal(to: string, data: SignalData) {
    this.#send({ data, to, type: "signal" });
  }

  /** Every server message, after the state reflects it. The media layer lives on these. */
  onMessage(listener: MessageListener): () => void {
    this.#messageListeners.add(listener);

    return () => {
      this.#messageListeners.delete(listener);
    };
  }

  #connect() {
    const url = new URL("/ws", location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => {
      this.#opened();
    });
    socket.addEventListener("message", (event: MessageEvent<string>) => {
      this.#receive(event.data);
    });
    socket.addEventListener("close", () => {
      this.#closed();
    });
    this.#socket = socket;
  }

  #opened() {
    this.#retries = 0;
    this.#update({ ...this.#state, connection: "open" });
    this.#raw(this.#hello());

    if (this.#entry !== undefined) {
      this.#raw(this.#entry.message);
    }

    for (const message of this.#outbox.splice(0)) {
      this.#raw(message);
    }
  }

  #closed() {
    // A create-room in flight is lost with the socket; replaying it would make a
    // room nobody waits for, so the form gets an error and can try again.
    if (this.#reply !== undefined) {
      this.#reply.reject(
        new Error("Lost the connection before the room was created. Try again.")
      );
      this.#reply = undefined;
      this.#dropQueued("create-room");
    }

    this.#update({ ...this.#state, connection: "reconnecting" });
    const delay = Math.min(MAX_BACKOFF_MS, 250 * 2 ** this.#retries);
    this.#retries += 1;
    setTimeout(() => {
      this.#connect();
    }, delay);
  }

  #receive(raw: string) {
    const message = parseServerMessage(raw);

    if (message === undefined) {
      return;
    }

    if (message.type !== "signal") {
      const refused = this.#forgetEntryAfter(message);
      const next = reduce(this.#state, message);

      this.#settleReply(message);
      // A refused rejoin means the room this tab still shows is gone.
      this.#update(
        refused ? { ...next, role: undefined, room: undefined } : next
      );
    }

    for (const listener of this.#messageListeners) {
      listener(message);
    }
  }

  /** Drops the entry once replaying it cannot work. True when the server refused it. */
  #forgetEntryAfter(message: ServerMessage): boolean {
    const ended = message.type === "room-closed" || message.type === "kicked";
    const refused = message.type === "error" && ENTRY_ERRORS.has(message.code);

    if ((ended || refused) && this.#entry !== undefined) {
      forgetHostGrant(this.#entry.inviteCode);
      this.#entry = undefined;

      return refused;
    }

    return false;
  }

  #settleReply(message: ServerMessage) {
    if (message.type === "room-created" || message.type === "error") {
      this.#reply?.resolve(message);
      this.#reply = undefined;
    }
  }

  #dropQueued(type: ClientMessage["type"]) {
    const kept = this.#outbox.filter((message) => message.type !== type);

    this.#outbox.splice(0, this.#outbox.length, ...kept);
  }

  async #nextReply(): Promise<ServerMessage> {
    this.#reply = Promise.withResolvers<ServerMessage>();

    return await this.#reply.promise;
  }

  #hello(): ClientMessage {
    return {
      clientId: this.#identity.clientId,
      profile: this.#identity.profile,
      type: "hello",
    };
  }

  #send(message: ClientMessage) {
    if (this.#state.connection === "open") {
      this.#raw(message);
    } else {
      this.#outbox.push(message);
    }
  }

  #raw(message: ClientMessage) {
    this.#socket?.send(JSON.stringify(message));
  }

  #update(state: SignalingState) {
    this.#state = state;

    for (const listener of this.#listeners) {
      listener();
    }
  }
}
