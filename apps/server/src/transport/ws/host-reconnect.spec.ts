import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { GRACE_MS, createWorld } from "./test-world.ts";
import type { World } from "./test-world.ts";

let world: World;

beforeEach(() => {
  world = createWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("when the host drops", () => {
  it("holds the room for the grace period and hands it back with the token", () => {
    vi.useFakeTimers();
    const { host, hostToken, inviteCode, roomId } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.channel.close();
    expect(ana.last()).toStrictEqual({
      graceMs: GRACE_MS,
      type: "host-reconnecting",
    });

    vi.advanceTimersByTime(GRACE_MS - 1);
    const back = world.connect("cli_host");
    back.say({ hostToken, roomId, type: "resume-host" });

    // Same peerId as before the drop, so viewers accept the new offers.
    expect(back.last()).toMatchObject({
      role: "host",
      room: { host: { peerId: host.peerId }, hostConnected: true },
      type: "room-joined",
    });
    expect(ana.last()).toMatchObject({
      host: { peerId: host.peerId },
      type: "host-returned",
    });
    vi.advanceTimersByTime(1);
    expect(ana.find("room-closed")).toBeUndefined();
  });

  it("closes the room when the grace period runs out", () => {
    vi.useFakeTimers();
    const { host, hostToken, inviteCode, roomId } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.channel.close();
    vi.advanceTimersByTime(GRACE_MS);

    expect(ana.last()).toStrictEqual({
      reason: "host-timeout",
      type: "room-closed",
    });
    const late = world.connect("cli_host");
    late.say({ hostToken, roomId, type: "resume-host" });
    expect(late.last()).toMatchObject({ code: "room-not-found" });
  });

  it("refuses to hand the room to someone without the token", () => {
    const { roomId } = world.hostRoom();
    const thief = world.connect("cli_thief");

    thief.say({ hostToken: "htk_guessed", roomId, type: "resume-host" });

    expect(thief.last()).toMatchObject({ code: "invalid-host-token" });
  });

  it("treats a second hello with the same clientId as the reconnect", () => {
    const { host, hostToken, inviteCode, roomId } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    const newTab = world.connect("cli_host");
    const before = ana.inbox.length;
    newTab.say({ hostToken, roomId, type: "resume-host" });
    host.channel.close();

    expect(host.closed).toBe(true);
    expect(ana.inbox.slice(before)).toMatchObject([{ type: "host-returned" }]);
    expect(newTab.last()).toMatchObject({
      role: "host",
      type: "room-joined",
    });
  });
});

describe("when the host comes back without the token", () => {
  // A new tab, or a reopened one, has the clientId from localStorage but no token.
  it("hands the room back when the host's own client joins by invite code", () => {
    vi.useFakeTimers();
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.channel.close();
    const back = world.connect("cli_host");
    back.say({ inviteCode, type: "join-room" });

    expect(back.last()).toMatchObject({
      role: "host",
      room: {
        host: { peerId: host.peerId },
        hostConnected: true,
        viewers: [{ peerId: ana.peerId }],
      },
      type: "room-joined",
    });
    expect(ana.last()).toMatchObject({ type: "host-returned" });
    vi.advanceTimersByTime(GRACE_MS);
    expect(ana.find("room-closed")).toBeUndefined();
  });

  it("lets the host's own client back in without the room password", () => {
    const { host, inviteCode } = world.hostRoom({ password: "s3cret" });

    host.channel.close();
    const back = world.connect("cli_host");
    back.say({ inviteCode, type: "join-room" });

    expect(back.last()).toMatchObject({ role: "host", type: "room-joined" });
  });
});

describe("after the host moves on", () => {
  it("does not tell them the old room closed once they are in another", () => {
    vi.useFakeTimers();
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.channel.close();
    const moved = world.connect("cli_host");
    moved.say({ type: "create-room", visibility: "unlisted" });
    vi.advanceTimersByTime(GRACE_MS);

    expect(ana.last()).toMatchObject({
      reason: "host-timeout",
      type: "room-closed",
    });
    expect(moved.find("room-closed")).toBeUndefined();
  });

  it("points viewers at the new host when the token comes back on another client", () => {
    const { hostToken, inviteCode, roomId } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    const newcomer = world.connect("cli_new_profile");
    newcomer.say({ hostToken, roomId, type: "resume-host" });

    expect(ana.last()).toMatchObject({
      host: { peerId: newcomer.peerId },
      type: "host-returned",
    });
  });
});
