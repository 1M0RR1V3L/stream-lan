import type { ServerMessage } from "@stream-lan/shared";

import type { Room } from "./domain/room.ts";

/** Storage for rooms. In memory today; the place a SQLite adapter would plug in. */
export interface RoomRepository {
  get: (id: string) => Room | undefined;
  byInviteCode: (inviteCode: string) => Room | undefined;
  save: (room: Room) => void;
  delete: (id: string) => void;
  listed: () => Room[];
}

// ponytail: use cases emit wire messages directly. Split them into domain events plus
// a mapper in the transport adapter once a second transport (WHIP over HTTP) exists.
export interface Notifier {
  send: (clientId: string, message: ServerMessage) => void;
}
