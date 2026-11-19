import type { RoomState } from "@stream-lan/shared";
import { describe, expect, it } from "vite-plus/test";

import { initialState, reduce } from "./state.ts";
import type { SignalingState } from "./state.ts";

const ana = {
  peerId: "peer_ana",
  profile: { color: "#ff8800", nickname: "Ana" },
};

const bia = {
  peerId: "peer_bia",
  profile: { color: "#3366ff", nickname: "Bia" },
};

const room: RoomState = {
  hasPassword: false,
  host: ana,
  hostConnected: true,
  id: "room_V1StGXR8_Z5jdHi6B-myT",
  inviteCode: "K7MP2QXD",
  maxViewers: 6,
  streamState: "stopped",
  viewers: [],
  visibility: "unlisted",
};

const inRoom: SignalingState = { ...initialState, role: "host", room };

describe(reduce, () => {
  it("does not list a viewer twice when the join is replayed after a reconnect", () => {
    const once = reduce(inRoom, { peer: bia, type: "peer-joined" });
    const twice = reduce(once, { peer: bia, type: "peer-joined" });

    expect(twice.room?.viewers).toStrictEqual([bia]);
  });

  it("drops the room and says why when it closes", () => {
    const closed = reduce(inRoom, {
      reason: "host-timeout",
      type: "room-closed",
    });

    expect(closed).toMatchObject({
      notice: { kind: "closed", reason: "host-timeout" },
      role: undefined,
      room: undefined,
    });
  });

  it("ignores room updates that arrive after leaving", () => {
    const left = reduce(inRoom, { type: "kicked" });

    expect(reduce(left, { host: ana, type: "host-returned" })).toBe(left);
  });

  it("clears a previous error once the room is joined", () => {
    const refused = reduce(initialState, {
      code: "wrong-password",
      message: "Wrong password.",
      type: "error",
    });

    expect(
      reduce(refused, { role: "viewer", room, type: "room-joined" }).notice
    ).toBeUndefined();
  });
});
