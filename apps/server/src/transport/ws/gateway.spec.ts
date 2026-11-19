import type { SignalData } from "@stream-lan/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { FakeSocket, createWorld } from "./test-world.ts";
import type { World } from "./test-world.ts";

let world: World;

beforeEach(() => {
  world = createWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("joining a room", () => {
  it("lets a viewer in with the right password and tells the host", () => {
    const { host, inviteCode, roomId } = world.hostRoom({
      password: "hunter2",
    });

    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, password: "hunter2", type: "join-room" });

    expect(ana.find("room-joined")).toMatchObject({
      role: "viewer",
      room: { hasPassword: true, id: roomId, inviteCode },
    });
    expect(host.last()).toMatchObject({
      peer: { peerId: ana.peerId },
      type: "peer-joined",
    });
  });

  it("finds the room by its invite code, never by its ID", () => {
    const { roomId } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode: roomId, type: "join-room" });

    expect(ana.last()).toMatchObject({ code: "invalid-message" });
    expect(ana.find("room-joined")).toBeUndefined();
  });

  it("refuses a missing password, an unknown code, and a full room", () => {
    const { inviteCode } = world.hostRoom({ password: "hunter2" });
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    expect(ana.last()).toMatchObject({ code: "wrong-password" });
    ana.say({ inviteCode: "00000000", type: "join-room" });
    expect(ana.last()).toMatchObject({ code: "room-not-found" });

    world.connect("cli_bia").say({
      inviteCode,
      password: "hunter2",
      type: "join-room",
    });
    world.connect("cli_caio").say({
      inviteCode,
      password: "hunter2",
      type: "join-room",
    });
    ana.say({ inviteCode, password: "hunter2", type: "join-room" });
    expect(ana.last()).toMatchObject({ code: "room-full" });
  });

  it("keeps a removed viewer out", () => {
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.say({ peerId: ana.peerId, type: "kick-peer" });
    ana.say({ inviteCode, type: "join-room" });

    expect(ana.find("kicked")).toBeDefined();
    expect(ana.last()).toMatchObject({ code: "banned" });
    expect(host.find("peer-left")).toMatchObject({ peerId: ana.peerId });
  });

  it("lists only public rooms in the lobby", () => {
    world.hostRoom();
    const { inviteCode } = world.hostRoom({ id: "cli_host2", listed: true });
    const ana = world.connect("cli_ana");

    ana.say({ type: "list-rooms" });

    expect(
      ana.find("room-list")?.rooms.map((room) => room.inviteCode)
    ).toStrictEqual([inviteCode]);
  });
});

describe("identity", () => {
  it("never shows a clientId, the session credential, to anyone else", () => {
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.say({ type: "list-rooms" });

    expect(JSON.stringify(ana.inbox)).not.toMatch(/cli_host/u);
    expect(JSON.stringify(host.inbox)).not.toMatch(/cli_ana/u);
    expect(ana.find("room-joined")?.room.host.peerId).toBe(host.peerId);
  });

  it("releases the first identity when a socket says hello as someone else", () => {
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");
    const anaPeerId = ana.peerId;

    ana.say({ inviteCode, type: "join-room" });
    ana.say({
      clientId: "cli_other",
      profile: { color: "#3366ff", nickname: "other" },
      type: "hello",
    });

    expect(host.find("peer-left")).toStrictEqual({
      peerId: anaPeerId,
      type: "peer-left",
    });
  });
});

describe("relaying", () => {
  it("connects the host with a viewer, never two viewers", () => {
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");
    const bia = world.connect("cli_bia");

    const data: SignalData = {
      description: { sdp: "v=0", type: "offer" },
      kind: "description",
    };

    ana.say({ inviteCode, type: "join-room" });
    bia.say({ inviteCode, type: "join-room" });
    host.say({ data, to: ana.peerId, type: "signal" });
    ana.say({ data, to: bia.peerId, type: "signal" });

    expect(ana.find("signal")).toStrictEqual({
      data,
      from: host.peerId,
      type: "signal",
    });
    expect(ana.last()).toMatchObject({ code: "peer-not-found" });
    expect(bia.find("signal")).toBeUndefined();
  });

  it("refuses everything before hello and any malformed frame", () => {
    const stranger = new FakeSocket(world.gateway);

    stranger.say({ type: "list-rooms" });
    expect(stranger.last()).toMatchObject({ code: "hello-required" });
    stranger.channel.receive("not json");
    expect(stranger.last()).toMatchObject({ code: "invalid-message" });
  });

  it("lets only the host announce the stream state", () => {
    const { host, inviteCode } = world.hostRoom();
    const ana = world.connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    ana.say({ state: "sharing", type: "stream-state" });
    expect(ana.last()).toMatchObject({ code: "not-host" });
    host.say({ state: "sharing", type: "stream-state" });
    expect(ana.last()).toStrictEqual({
      state: "sharing",
      type: "stream-state",
    });
  });
});
