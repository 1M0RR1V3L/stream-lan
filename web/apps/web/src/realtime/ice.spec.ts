import { describe, expect, it } from "vite-plus/test";

import { unmaskHostCandidate } from "./ice";

const MASKED =
  "candidate:842163049 1 udp 1677729535 3f2a9c1e-5b7d-4e8f-a1b2-c3d4e5f60718.local 54321 typ host generation 0";

describe(unmaskHostCandidate, () => {
  it("offers the page's IPv4 in place of the mDNS name and keeps the port", () => {
    expect(unmaskHostCandidate(MASKED, "10.144.97.143")).toBe(
      "candidate:842163049 1 udp 1677729535 10.144.97.143 54321 typ host generation 0"
    );
  });

  it("keeps the mDNS name when the page was opened by name or loopback", () => {
    expect(unmaskHostCandidate(MASKED, "localhost")).toBeUndefined();
    expect(unmaskHostCandidate(MASKED, "[::1]")).toBeUndefined();
    expect(unmaskHostCandidate(MASKED, "127.0.0.1")).toBeUndefined();
  });

  it("leaves candidates that already carry an IP", () => {
    const plain =
      "candidate:1 1 udp 2122260223 192.168.0.30 54321 typ host generation 0";

    expect(unmaskHostCandidate(plain, "10.144.97.143")).toBeUndefined();
  });

  it("leaves the end-of-candidates marker alone", () => {
    expect(unmaskHostCandidate("", "10.144.97.143")).toBeUndefined();
  });
});
