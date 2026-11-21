import type { Room } from "../domain/room.ts";
import type { RoomRepository } from "../ports.ts";

export class InMemoryRoomRepository implements RoomRepository {
  readonly #rooms = new Map<string, Room>();
  readonly #idsByInviteCode = new Map<string, string>();

  get(id: string): Room | undefined {
    return this.#rooms.get(id);
  }

  byInviteCode(inviteCode: string): Room | undefined {
    const id = this.#idsByInviteCode.get(inviteCode);

    return id === undefined ? undefined : this.#rooms.get(id);
  }

  save(room: Room) {
    this.#rooms.set(room.id, room);
    this.#idsByInviteCode.set(room.inviteCode, room.id);
  }

  delete(id: string) {
    const room = this.#rooms.get(id);

    if (room !== undefined) {
      this.#idsByInviteCode.delete(room.inviteCode);
      this.#rooms.delete(id);
    }
  }

  listed(): Room[] {
    return [...this.#rooms.values()].filter(
      (room) => room.visibility === "listed"
    );
  }
}
