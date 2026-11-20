import { describe, expect, it } from "vite-plus/test";

import { streamStateToAnnounce } from "./host-broadcast.ts";

describe("streamStateToAnnounce", () => {
  it("stops a room that says sharing after a reload lost the capture", () => {
    expect(streamStateToAnnounce("sharing", false)).toBe("stopped");
  });

  it("restores sharing when a tab with a live capture retakes a stopped room", () => {
    expect(streamStateToAnnounce("stopped", true)).toBe("sharing");
  });

  it("leaves a room alone when it already matches the capture", () => {
    expect(streamStateToAnnounce("sharing", true)).toBeUndefined();
    expect(streamStateToAnnounce("idle", false)).toBeUndefined();
    expect(streamStateToAnnounce("stopped", false)).toBeUndefined();
  });
});
