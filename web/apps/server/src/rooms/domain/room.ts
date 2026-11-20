import { createHash, timingSafeEqual } from "node:crypto";

import type {
  ErrorCode,
  ListedRoom,
  RoomState,
  StreamState,
  Visibility,
} from "@stream-lan/shared";

import { toPeer } from "../../sessions/domain/session.ts";
import type { Member } from "../../sessions/domain/session.ts";

/** `id` is the room's identity; `inviteCode` is only how people find it. */
export interface Room {
  id: string;
  inviteCode: string;
  visibility: Visibility;
  passwordHash: Buffer | undefined;
  maxViewers: number;
  host: Member;
  hostToken: string;
  hostConnected: boolean;
  streamState: StreamState;
  /** Keyed by clientId. */
  viewers: Map<string, Member>;
  banned: Set<string>;
}

export interface NewRoom {
  id: string;
  inviteCode: string;
  host: Member;
  hostToken: string;
  visibility: Visibility;
  password: string | undefined;
  maxViewers: number;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function passwordMatches(room: Room, password: string | undefined): boolean {
  if (room.passwordHash === undefined) {
    return true;
  }

  return (
    password !== undefined &&
    timingSafeEqual(room.passwordHash, digest(password))
  );
}

export function createRoom(input: NewRoom): Room {
  return {
    banned: new Set(),
    host: input.host,
    hostConnected: true,
    hostToken: input.hostToken,
    id: input.id,
    inviteCode: input.inviteCode,
    maxViewers: input.maxViewers,
    passwordHash:
      input.password === undefined ? undefined : digest(input.password),
    streamState: "idle",
    viewers: new Map(),
    visibility: input.visibility,
  };
}

/** Why this person may not join as a viewer, or `undefined` when they may. */
export function joinRefusal(
  room: Room,
  clientId: string,
  password: string | undefined
): ErrorCode | undefined {
  if (room.banned.has(clientId)) {
    return "banned";
  }

  if (!passwordMatches(room, password)) {
    return "wrong-password";
  }

  return room.viewers.size >= room.maxViewers ? "room-full" : undefined;
}

export function isHost(room: Room, clientId: string): boolean {
  return room.host.clientId === clientId;
}

// Tokens and passwords live only in memory, but comparing them still must not leak timing.
export function hostTokenMatches(room: Room, token: string): boolean {
  return timingSafeEqual(digest(room.hostToken), digest(token));
}

/** Everyone in the room: the host first, then the viewers. */
export function memberIds(room: Room): string[] {
  return [room.host.clientId, ...room.viewers.keys()];
}

/** The clientId behind a peerId, for members of this room only. */
export function clientIdOf(room: Room, peerId: string): string | undefined {
  const members = [room.host, ...room.viewers.values()];

  return members.find((member) => member.peerId === peerId)?.clientId;
}

/** Mesh: every connection has the host on one end, so viewers never signal each other. */
export function canSignal(room: Room, from: string, to: string): boolean {
  const members = memberIds(room);

  return (
    from !== to &&
    members.includes(from) &&
    members.includes(to) &&
    (isHost(room, from) || isHost(room, to))
  );
}

export function roomState(room: Room): RoomState {
  return {
    hasPassword: room.passwordHash !== undefined,
    host: toPeer(room.host),
    hostConnected: room.hostConnected,
    id: room.id,
    inviteCode: room.inviteCode,
    maxViewers: room.maxViewers,
    streamState: room.streamState,
    viewers: Array.from(room.viewers.values(), toPeer),
    visibility: room.visibility,
  };
}

export function listedRoom(room: Room): ListedRoom {
  return {
    hasPassword: room.passwordHash !== undefined,
    host: toPeer(room.host),
    id: room.id,
    inviteCode: room.inviteCode,
    maxViewers: room.maxViewers,
    viewerCount: room.viewers.size,
  };
}
