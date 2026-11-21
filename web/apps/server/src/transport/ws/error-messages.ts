import type { ErrorCode } from "@stream-lan/shared";

import type { Connection } from "./socket-directory.ts";

const ERROR_MESSAGES: Record<ErrorCode, string> = {
  "already-in-room": "Leave the current room first.",
  banned: "The host removed you from this room.",
  "hello-required": "Send hello before anything else.",
  "invalid-host-token": "This browser tab no longer owns the room.",
  "invalid-message": "The server could not read that message.",
  "not-host": "Only the host can do that.",
  "not-in-room": "You are not in a room.",
  "peer-not-found": "That person is not in the room.",
  "room-full": "This room is full.",
  "room-not-found": "This room does not exist or has closed.",
  "wrong-password": "Wrong password.",
};

export function sendError(connection: Connection, code: ErrorCode) {
  connection.send({ code, message: ERROR_MESSAGES[code], type: "error" });
}
