import { describe, expect, it } from "vite-plus/test";

import { parseClientMessage } from "./protocol.ts";

const hello = {
  clientId: "cli_V1StGXR8_Z5jdHi6B-myT",
  profile: { color: "#ff8800", nickname: "  Ana  " },
  type: "hello",
};

describe(parseClientMessage, () => {
  it("trims the nickname it accepts", () => {
    expect(parseClientMessage(JSON.stringify(hello))).toMatchObject({
      profile: { nickname: "Ana" },
    });
  });

  it("rejects frames that are not JSON or not a known message", () => {
    expect(parseClientMessage("{not json")).toBeUndefined();
    expect(
      parseClientMessage(JSON.stringify({ type: "shutdown" }))
    ).toBeUndefined();
    expect(parseClientMessage("null")).toBeUndefined();
  });

  it("rejects ids without their domain prefix", () => {
    const unprefixed = { ...hello, clientId: "V1StGXR8_Z5jdHi6B-myT" };
    expect(parseClientMessage(JSON.stringify(unprefixed))).toBeUndefined();

    const resume = {
      hostToken: "htk_x",
      roomId: "room_x",
      type: "resume-host",
    };

    expect(parseClientMessage(JSON.stringify(resume))).toStrictEqual(resume);
    expect(
      parseClientMessage(JSON.stringify({ ...resume, hostToken: "cli_x" }))
    ).toBeUndefined();
    // An invite code is not a room ID, so it cannot resume a room.
    expect(
      parseClientMessage(JSON.stringify({ ...resume, roomId: "K7MP2QXD" }))
    ).toBeUndefined();
  });

  it("rejects invite codes in display format or with ambiguous letters", () => {
    expect(
      parseClientMessage(
        JSON.stringify({ inviteCode: "K7MP-2QXD", type: "join-room" })
      )
    ).toBeUndefined();
    expect(
      parseClientMessage(
        JSON.stringify({ inviteCode: "K7MP2QXU", type: "join-room" })
      )
    ).toBeUndefined();
  });

  it("rejects a whitespace-only nickname", () => {
    const blank = { ...hello, profile: { color: "#ff8800", nickname: "   " } };
    expect(parseClientMessage(JSON.stringify(blank))).toBeUndefined();
  });

  it("carries ICE candidates whose optional fields are null", () => {
    const signal = {
      data: {
        candidate: {
          candidate: "candidate:1 1 udp 1 10.0.0.2 5000 typ host",
          sdpMLineIndex: null,
          sdpMid: null,
        },
        kind: "candidate",
      },
      to: "peer_V1StGXR8_Z5jdHi6B-myT",
      type: "signal",
    };

    expect(parseClientMessage(JSON.stringify(signal))).toMatchObject({
      type: "signal",
    });
  });
});
