import { describe, expect, it } from "vite-plus/test";

import {
  createClientId,
  createHostToken,
  createInviteCode,
  createRoomId,
  formatInviteCode,
  normalizeInviteCode,
} from "./ids.ts";

describe("invite codes", () => {
  it("round-trips through the display format", () => {
    const code = createInviteCode();
    expect(normalizeInviteCode(formatInviteCode(code))).toBe(code);
  });

  it("accepts what people type: lowercase, spaces, and confusable letters", () => {
    expect(normalizeInviteCode("k7mp-2qxd")).toBe("K7MP2QXD");
    expect(normalizeInviteCode(" K7MP 2QXD ")).toBe("K7MP2QXD");
    expect(normalizeInviteCode("K7MP-2QXO")).toBe("K7MP2QX0");
    expect(normalizeInviteCode("K7MP-2QXl")).toBe("K7MP2QX1");
  });

  it("rejects codes of the wrong length or with letters outside the alphabet", () => {
    expect(normalizeInviteCode("K7MP-2QX")).toBeUndefined();
    expect(normalizeInviteCode("K7MP-2QXDD")).toBeUndefined();
    expect(normalizeInviteCode("K7MP-2QXU")).toBeUndefined();
    expect(normalizeInviteCode("")).toBeUndefined();
  });
});

describe("prefixed ids", () => {
  it("never repeats across many draws", () => {
    const ids = new Set(Array.from({ length: 1000 }, createClientId));
    expect(ids.size).toBe(1000);
    expect(createHostToken()).toMatch(/^htk_[\w-]{21}$/u);
    expect(createRoomId()).toMatch(/^room_[\w-]{21}$/u);
  });
});
