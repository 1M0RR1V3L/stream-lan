import { describe, expect, it } from "vite-plus/test";

import { shareLink } from "./share-link";

describe("shareLink", () => {
  it("swaps a loopback host for the LAN address and keeps the port", () => {
    expect(
      shareLink("/r/K7MP-2QXD", "http://localhost:3000/", "10.144.97.143")
    ).toBe("http://10.144.97.143:3000/r/K7MP-2QXD");
    expect(shareLink("/r/A", "http://[::1]:5173/x", "10.144.97.143")).toBe(
      "http://10.144.97.143:5173/r/A"
    );
  });

  it("keeps the page host when it is already reachable", () => {
    expect(
      shareLink("/r/A", "http://192.168.0.30:3000/", "10.144.97.143")
    ).toBe("http://192.168.0.30:3000/r/A");
  });

  it("keeps localhost when no LAN address was found", () => {
    expect(shareLink("/r/A", "http://localhost:3000/", "")).toBe(
      "http://localhost:3000/r/A"
    );
  });
});
