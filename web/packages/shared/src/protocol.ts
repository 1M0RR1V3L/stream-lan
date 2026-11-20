import * as v from "valibot";

import { INVITE_CODE_PATTERN } from "./ids.ts";

export const DEFAULT_MAX_VIEWERS = 6;
export const MAX_VIEWERS_LIMIT = 8;
export const HOST_GRACE_MS = 60_000;

// An SDP offer with three codecs and a dozen candidates stays well under this.
export const MAX_MESSAGE_BYTES = 64 * 1024;

const InviteCode = v.pipe(v.string(), v.regex(INVITE_CODE_PATTERN));

const RoomId = v.pipe(v.string(), v.startsWith("room_"), v.maxLength(64));

// The clientId is the session credential and only ever travels in `hello`; everyone
// else in the room addresses a person by the peerId the server derives from it.
const ClientId = v.pipe(v.string(), v.startsWith("cli_"), v.maxLength(64));
const PeerId = v.pipe(v.string(), v.startsWith("peer_"), v.maxLength(64));
const HostToken = v.pipe(v.string(), v.startsWith("htk_"), v.maxLength(64));

export const ProfileSchema = v.object({
  color: v.pipe(v.string(), v.hexColor()),
  nickname: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(32)),
});

export const VisibilitySchema = v.picklist(["unlisted", "listed"]);

// `idle` until the host shares for the first time, so viewers can tell "not started" from "stopped".
export const StreamStateSchema = v.picklist(["idle", "sharing", "stopped"]);
const HostStreamState = v.picklist(["sharing", "stopped"]);

// Only SDP and ICE travel here, never browser-specific fields: a native host or an
// SFU can sit on the other side without the viewer changing (DECISIONS.md section 4).
const SignalDataSchema = v.variant("kind", [
  v.object({
    description: v.object({
      sdp: v.optional(v.string()),
      type: v.picklist(["offer", "answer", "pranswer", "rollback"]),
    }),
    kind: v.literal("description"),
  }),
  v.object({
    candidate: v.object({
      candidate: v.string(),
      sdpMLineIndex: v.nullish(v.number()),
      sdpMid: v.nullish(v.string()),
      usernameFragment: v.nullish(v.string()),
    }),
    kind: v.literal("candidate"),
  }),
]);

const Password = v.pipe(v.string(), v.minLength(1), v.maxLength(128));

export const ClientMessageSchema = v.variant("type", [
  v.object({
    clientId: ClientId,
    profile: ProfileSchema,
    type: v.literal("hello"),
  }),
  v.object({ type: v.literal("list-rooms") }),
  v.object({
    password: v.optional(Password),
    type: v.literal("create-room"),
    visibility: VisibilitySchema,
  }),
  v.object({
    inviteCode: InviteCode,
    password: v.optional(Password),
    type: v.literal("join-room"),
  }),
  v.object({ type: v.literal("leave-room") }),
  v.object({
    hostToken: HostToken,
    roomId: RoomId,
    type: v.literal("resume-host"),
  }),
  v.object({ state: HostStreamState, type: v.literal("stream-state") }),
  v.object({ peerId: PeerId, type: v.literal("kick-peer") }),
  v.object({ data: SignalDataSchema, to: PeerId, type: v.literal("signal") }),
]);

export const ERROR_CODES = [
  "invalid-message",
  "hello-required",
  "already-in-room",
  "not-in-room",
  "not-host",
  "room-not-found",
  "wrong-password",
  "room-full",
  "banned",
  "invalid-host-token",
  "peer-not-found",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type Profile = v.InferOutput<typeof ProfileSchema>;

export type Visibility = v.InferOutput<typeof VisibilitySchema>;

export type StreamState = v.InferOutput<typeof StreamStateSchema>;

export type SignalData = v.InferOutput<typeof SignalDataSchema>;

export type ClientMessage = v.InferOutput<typeof ClientMessageSchema>;

export interface Peer {
  peerId: string;
  profile: Profile;
}

export interface RoomState {
  id: string;
  inviteCode: string;
  visibility: Visibility;
  hasPassword: boolean;
  maxViewers: number;
  host: Peer;
  hostConnected: boolean;
  streamState: StreamState;
  viewers: Peer[];
}

export interface ListedRoom {
  id: string;
  inviteCode: string;
  host: Peer;
  viewerCount: number;
  maxViewers: number;
  hasPassword: boolean;
}

export type RoomClosedReason = "host-ended" | "host-timeout";

// The server builds these itself, so they are typed but never validated on receipt.
export type ServerMessage =
  | { type: "welcome"; peerId: string }
  | { type: "room-list"; rooms: ListedRoom[] }
  | {
      type: "room-created";
      roomId: string;
      inviteCode: string;
      hostToken: string;
    }
  | { type: "room-joined"; role: "host" | "viewer"; room: RoomState }
  | { type: "peer-joined"; peer: Peer }
  | { type: "peer-left"; peerId: string }
  | { type: "host-reconnecting"; graceMs: number }
  | { type: "host-returned"; host: Peer }
  | { type: "room-closed"; reason: RoomClosedReason }
  | { type: "stream-state"; state: StreamState }
  | { type: "kicked" }
  | { type: "signal"; from: string; data: SignalData }
  | { type: "error"; code: ErrorCode; message: string };

const ClientFrameSchema = v.pipe(
  v.string(),
  v.parseJson(),
  ClientMessageSchema
);

/** Parses one raw WebSocket frame. Anything that is not a valid message is `undefined`. */
export function parseClientMessage(raw: string): ClientMessage | undefined {
  const result = v.safeParse(ClientFrameSchema, raw);

  return result.success ? result.output : undefined;
}
