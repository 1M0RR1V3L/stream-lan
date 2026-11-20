import {
  createHostToken,
  createInviteCode,
  createRoomId,
} from "@stream-lan/shared";
import type {
  ErrorCode,
  RoomClosedReason,
  ServerMessage,
  StreamState,
  Visibility,
} from "@stream-lan/shared";

import { asMember, toPeer } from "../../sessions/domain/session.ts";
import type { Session } from "../../sessions/domain/session.ts";
import type { SessionRepository } from "../../sessions/ports.ts";
import {
  clientIdOf,
  createRoom,
  hostTokenMatches,
  isHost,
  joinRefusal,
  listedRoom,
  memberIds,
  roomState,
} from "../domain/room.ts";
import type { Room } from "../domain/room.ts";
import type { Notifier, RoomRepository } from "../ports.ts";

export interface RoomDependencies {
  notifier: Notifier;
  rooms: RoomRepository;
  sessions: SessionRepository;
}

export interface RoomPolicy {
  hostGraceMs: number;
  maxViewers: number;
}

function hostRefusal(
  room: Room | undefined,
  session: Session
): ErrorCode | undefined {
  if (room === undefined) {
    return "not-in-room";
  }

  return isHost(room, session.clientId) ? undefined : "not-host";
}

/** Room use cases. Each returns the error to show the caller, or `undefined`. */
export class RoomService {
  readonly #rooms: RoomRepository;
  readonly #sessions: SessionRepository;
  readonly #notifier: Notifier;
  readonly #policy: RoomPolicy;
  readonly #graceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(dependencies: RoomDependencies, policy: RoomPolicy) {
    this.#rooms = dependencies.rooms;
    this.#sessions = dependencies.sessions;
    this.#notifier = dependencies.notifier;
    this.#policy = policy;
  }

  list(session: Session) {
    this.#notifier.send(session.clientId, {
      rooms: this.#rooms.listed().map(listedRoom),
      type: "room-list",
    });
  }

  create(
    session: Session,
    input: { visibility: Visibility; password?: string }
  ): ErrorCode | undefined {
    if (session.roomId !== undefined) {
      return "already-in-room";
    }

    const room = createRoom({
      host: asMember(session),
      hostToken: createHostToken(),
      id: createRoomId(),
      inviteCode: this.#unusedInviteCode(),
      maxViewers: this.#policy.maxViewers,
      password: input.password,
      visibility: input.visibility,
    });

    this.#rooms.save(room);
    this.#enter(session, room);
    this.#notifier.send(session.clientId, {
      hostToken: room.hostToken,
      inviteCode: room.inviteCode,
      roomId: room.id,
      type: "room-created",
    });
    this.#notifyJoined(session, room);

    return undefined;
  }

  join(
    session: Session,
    inviteCode: string,
    password: string | undefined
  ): ErrorCode | undefined {
    const room = this.#rooms.byInviteCode(inviteCode);

    if (session.roomId !== undefined) {
      return "already-in-room";
    }

    if (room === undefined) {
      return "room-not-found";
    }

    // The clientId is private to the host's browser profile, so it proves ownership as
    // well as the token does; a tab that lost the token still gets its room back.
    if (isHost(room, session.clientId)) {
      this.#retake(session, room);

      return undefined;
    }

    const refusal = joinRefusal(room, session.clientId, password);

    if (refusal !== undefined) {
      return refusal;
    }

    const member = asMember(session);

    room.viewers.set(session.clientId, member);
    this.#enter(session, room);
    this.#notifyJoined(session, room);
    this.#broadcast(
      room,
      { peer: toPeer(member), type: "peer-joined" },
      session.clientId
    );

    return undefined;
  }

  leave(session: Session): ErrorCode | undefined {
    const room = this.#roomOf(session);

    if (room === undefined) {
      return "not-in-room";
    }

    if (isHost(room, session.clientId)) {
      this.#close(room, "host-ended");
    } else {
      this.#removeViewer(room, session.clientId);
    }

    return undefined;
  }

  resumeHost(
    session: Session,
    roomId: string,
    hostToken: string
  ): ErrorCode | undefined {
    const room = this.#rooms.get(roomId);

    if (room === undefined) {
      return "room-not-found";
    }

    if (!hostTokenMatches(room, hostToken)) {
      return "invalid-host-token";
    }

    if (session.roomId !== undefined && session.roomId !== roomId) {
      return "already-in-room";
    }

    this.#retake(session, room);

    return undefined;
  }

  setStreamState(
    session: Session,
    state: Exclude<StreamState, "idle">
  ): ErrorCode | undefined {
    const room = this.#roomOf(session);
    const refusal = hostRefusal(room, session);

    if (refusal !== undefined || room === undefined) {
      return refusal ?? "not-in-room";
    }

    room.streamState = state;
    this.#broadcast(room, { state, type: "stream-state" }, session.clientId);

    return undefined;
  }

  kick(session: Session, peerId: string): ErrorCode | undefined {
    const room = this.#roomOf(session);
    const refusal = hostRefusal(room, session);

    if (refusal !== undefined || room === undefined) {
      return refusal ?? "not-in-room";
    }

    const clientId = clientIdOf(room, peerId);

    if (clientId === undefined || !room.viewers.has(clientId)) {
      return "peer-not-found";
    }

    room.banned.add(clientId);
    this.#notifier.send(clientId, { type: "kicked" });
    this.#removeViewer(room, clientId);

    return undefined;
  }

  /** The socket is gone: a host keeps the room for the grace period, a viewer leaves. */
  disconnect(session: Session) {
    const room = this.#roomOf(session);

    if (room === undefined) {
      return;
    }

    if (!isHost(room, session.clientId)) {
      this.#removeViewer(room, session.clientId);

      return;
    }

    room.hostConnected = false;
    session.roomId = undefined;
    this.#broadcast(room, {
      graceMs: this.#policy.hostGraceMs,
      type: "host-reconnecting",
    });

    const timer = setTimeout(() => {
      this.#close(room, "host-timeout");
    }, this.#policy.hostGraceMs);

    timer.unref();
    this.#graceTimers.set(room.id, timer);
  }

  #unusedInviteCode(): string {
    let code = createInviteCode();

    while (this.#rooms.byInviteCode(code) !== undefined) {
      code = createInviteCode();
    }

    return code;
  }

  #roomOf(session: Session): Room | undefined {
    return session.roomId === undefined
      ? undefined
      : this.#rooms.get(session.roomId);
  }

  #enter(session: Session, room: Room) {
    session.roomId = room.id;
    this.#sessions.save(session);
  }

  #retake(session: Session, room: Room) {
    clearTimeout(this.#graceTimers.get(room.id));
    this.#graceTimers.delete(room.id);
    room.host = asMember(session);
    room.hostConnected = true;
    this.#enter(session, room);
    this.#notifyJoined(session, room);
    this.#broadcast(
      room,
      { host: toPeer(room.host), type: "host-returned" },
      session.clientId
    );
  }

  #notifyJoined(session: Session, room: Room) {
    this.#notifier.send(session.clientId, {
      role: isHost(room, session.clientId) ? "host" : "viewer",
      room: roomState(room),
      type: "room-joined",
    });
  }

  #close(room: Room, reason: RoomClosedReason) {
    clearTimeout(this.#graceTimers.get(room.id));
    this.#graceTimers.delete(room.id);
    this.#broadcast(room, { reason, type: "room-closed" });
    this.#rooms.delete(room.id);

    for (const clientId of memberIds(room)) {
      this.#release(clientId, room);
    }
  }

  #removeViewer(room: Room, clientId: string) {
    const viewer = room.viewers.get(clientId);

    room.viewers.delete(clientId);
    this.#release(clientId, room);

    if (viewer !== undefined) {
      this.#broadcast(room, { peerId: viewer.peerId, type: "peer-left" });
    }
  }

  #release(clientId: string, room: Room) {
    const member = this.#sessions.get(clientId);

    if (member?.roomId === room.id) {
      member.roomId = undefined;
      this.#sessions.save(member);
    }
  }

  // A host who dropped and moved to another room is still `room.host` here until the
  // grace period ends; only people whose session points at this room hear about it.
  #broadcast(room: Room, message: ServerMessage, except?: string) {
    for (const clientId of memberIds(room)) {
      const inRoom = this.#sessions.get(clientId)?.roomId === room.id;

      if (clientId !== except && inRoom) {
        this.#notifier.send(clientId, message);
      }
    }
  }
}
