import type {
  ClientMessage,
  ServerMessage,
  SignalData,
} from "@stream-lan/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { createGateway } from "../../app.ts";
import type { Channel, Gateway } from "./gateway.ts";

const GRACE_MS = 60_000;

class FakeSocket {
  readonly inbox: ServerMessage[] = [];
  readonly channel: Channel;
  closed = false;

  constructor(gateway: Gateway) {
    this.channel = gateway.open({
      close: () => {
        this.closed = true;
      },
      send: (message) => {
        this.inbox.push(message);
      },
    });
  }

  say(message: ClientMessage) {
    this.channel.receive(JSON.stringify(message));
  }

  /** What the rest of the room calls this person, from the server's welcome. */
  get peerId(): string {
    return this.find("welcome")?.peerId ?? "";
  }

  last(): ServerMessage | undefined {
    return this.inbox.at(-1);
  }

  find<T extends ServerMessage["type"]>(type: T) {
    return this.inbox.findLast(
      (message): message is Extract<ServerMessage, { type: T }> =>
        message.type === type
    );
  }
}

let gateway: Gateway;

beforeEach(() => {
  gateway = createGateway({ hostGraceMs: GRACE_MS, maxViewers: 2 });
});

afterEach(() => {
  vi.useRealTimers();
});

function connect(clientId: string): FakeSocket {
  const socket = new FakeSocket(gateway);

  socket.say({
    clientId,
    profile: { color: "#3366ff", nickname: clientId.slice(4) },
    type: "hello",
  });

  return socket;
}

function hostRoom(
  options: { id?: string; password?: string; listed?: boolean } = {}
) {
  const host = connect(options.id ?? "cli_host");

  host.say({
    password: options.password,
    type: "create-room",
    visibility: options.listed === true ? "listed" : "unlisted",
  });

  const created = host.find("room-created");

  if (created === undefined) {
    throw new Error("room was not created");
  }

  return {
    host,
    hostToken: created.hostToken,
    inviteCode: created.inviteCode,
    roomId: created.roomId,
  };
}

describe("joining a room", () => {
  it("lets a viewer in with the right password and tells the host", () => {
    const { host, inviteCode, roomId } = hostRoom({ password: "hunter2" });
    const ana = connect("cli_ana");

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
    const { roomId } = hostRoom();
    const ana = connect("cli_ana");

    ana.say({ inviteCode: roomId, type: "join-room" });

    expect(ana.last()).toMatchObject({ code: "invalid-message" });
    expect(ana.find("room-joined")).toBeUndefined();
  });

  it("refuses a missing password, an unknown code, and a full room", () => {
    const { inviteCode } = hostRoom({ password: "hunter2" });
    const ana = connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    expect(ana.last()).toMatchObject({ code: "wrong-password" });
    ana.say({ inviteCode: "00000000", type: "join-room" });
    expect(ana.last()).toMatchObject({ code: "room-not-found" });

    connect("cli_bia").say({
      inviteCode,
      password: "hunter2",
      type: "join-room",
    });
    connect("cli_caio").say({
      inviteCode,
      password: "hunter2",
      type: "join-room",
    });
    ana.say({ inviteCode, password: "hunter2", type: "join-room" });
    expect(ana.last()).toMatchObject({ code: "room-full" });
  });

  it("keeps a removed viewer out", () => {
    const { host, inviteCode } = hostRoom();
    const ana = connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.say({ peerId: ana.peerId, type: "kick-peer" });
    ana.say({ inviteCode, type: "join-room" });

    expect(ana.find("kicked")).toBeDefined();
    expect(ana.last()).toMatchObject({ code: "banned" });
    expect(host.find("peer-left")).toMatchObject({ peerId: ana.peerId });
  });

  it("lists only public rooms in the lobby", () => {
    hostRoom();
    const { inviteCode } = hostRoom({ id: "cli_host2", listed: true });
    const ana = connect("cli_ana");

    ana.say({ type: "list-rooms" });

    expect(
      ana.find("room-list")?.rooms.map((room) => room.inviteCode)
    ).toStrictEqual([inviteCode]);
  });
});

describe("identity", () => {
  it("never shows a clientId, the session credential, to anyone else", () => {
    const { host, inviteCode } = hostRoom();
    const ana = connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.say({ type: "list-rooms" });

    expect(JSON.stringify(ana.inbox)).not.toMatch(/cli_host/u);
    expect(JSON.stringify(host.inbox)).not.toMatch(/cli_ana/u);
    expect(ana.find("room-joined")?.room.host.peerId).toBe(host.peerId);
  });

  it("releases the first identity when a socket says hello as someone else", () => {
    const { host, inviteCode } = hostRoom();
    const ana = connect("cli_ana");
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
    const { host, inviteCode } = hostRoom();
    const ana = connect("cli_ana");
    const bia = connect("cli_bia");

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
    const stranger = new FakeSocket(gateway);

    stranger.say({ type: "list-rooms" });
    expect(stranger.last()).toMatchObject({ code: "hello-required" });
    stranger.channel.receive("not json");
    expect(stranger.last()).toMatchObject({ code: "invalid-message" });
  });

  it("lets only the host announce the stream state", () => {
    const { host, inviteCode } = hostRoom();
    const ana = connect("cli_ana");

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

describe("when the host drops", () => {
  it("holds the room for the grace period and hands it back with the token", () => {
    vi.useFakeTimers();
    const { host, hostToken, inviteCode, roomId } = hostRoom();
    const ana = connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.channel.close();
    expect(ana.last()).toStrictEqual({
      graceMs: GRACE_MS,
      type: "host-reconnecting",
    });

    vi.advanceTimersByTime(GRACE_MS - 1);
    const back = connect("cli_host");
    back.say({ hostToken, roomId, type: "resume-host" });

    // Same peerId as before the drop, so viewers accept the new offers.
    expect(back.last()).toMatchObject({
      role: "host",
      room: { host: { peerId: host.peerId }, hostConnected: true },
      type: "room-joined",
    });
    expect(ana.last()).toStrictEqual({ type: "host-returned" });
    vi.advanceTimersByTime(1);
    expect(ana.find("room-closed")).toBeUndefined();
  });

  it("closes the room when the grace period runs out", () => {
    vi.useFakeTimers();
    const { host, hostToken, inviteCode, roomId } = hostRoom();
    const ana = connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    host.channel.close();
    vi.advanceTimersByTime(GRACE_MS);

    expect(ana.last()).toStrictEqual({
      reason: "host-timeout",
      type: "room-closed",
    });
    const late = connect("cli_host");
    late.say({ hostToken, roomId, type: "resume-host" });
    expect(late.last()).toMatchObject({ code: "room-not-found" });
  });

  it("refuses to hand the room to someone without the token", () => {
    const { roomId } = hostRoom();
    const thief = connect("cli_thief");

    thief.say({ hostToken: "htk_guessed", roomId, type: "resume-host" });

    expect(thief.last()).toMatchObject({ code: "invalid-host-token" });
  });

  it("treats a second hello with the same clientId as the reconnect", () => {
    const { host, hostToken, inviteCode, roomId } = hostRoom();
    const ana = connect("cli_ana");

    ana.say({ inviteCode, type: "join-room" });
    const newTab = connect("cli_host");
    const before = ana.inbox.length;
    newTab.say({ hostToken, roomId, type: "resume-host" });
    host.channel.close();

    expect(host.closed).toBe(true);
    expect(ana.inbox.slice(before)).toStrictEqual([{ type: "host-returned" }]);
    expect(newTab.last()).toMatchObject({
      role: "host",
      type: "room-joined",
    });
  });
});
