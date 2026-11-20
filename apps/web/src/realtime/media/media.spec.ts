import { describe, expect, it } from "vite-plus/test";

import { CAPTURE_ERRORS, localhostUrl, mediaFailure } from "./capture.ts";
import { h264First } from "./tuning.ts";

function codec(mimeType: string, sdpFmtpLine?: string): RTCRtpCodec {
  return { clockRate: 90_000, mimeType, sdpFmtpLine };
}

describe(h264First, () => {
  it("moves every H.264 profile ahead and keeps the rest in browser order", () => {
    const codecs = [
      codec("video/VP8"),
      codec("video/H264", "profile-level-id=42e01f"),
      codec("video/VP9"),
      codec("video/H264", "profile-level-id=640c1f"),
      codec("video/rtx"),
    ];

    expect(h264First(codecs).map((entry) => entry.mimeType)).toStrictEqual([
      "video/H264",
      "video/H264",
      "video/VP8",
      "video/VP9",
      "video/rtx",
    ]);
  });

  it("leaves the list alone when the browser has no H.264", () => {
    const codecs = [codec("video/VP8"), codec("video/AV1")];

    expect(h264First(codecs)).toStrictEqual(codecs);
  });
});

describe(mediaFailure, () => {
  it("tells the host what to do after a cancelled or blocked picker", () => {
    const failure = mediaFailure(
      new DOMException("Permission denied", "NotAllowedError"),
      CAPTURE_ERRORS
    );

    expect(failure.name).toBe("CaptureError");
    expect(failure.message).toMatch(/cancelled or blocked/u);
  });

  it("keeps the browser's own text for failures it has no advice for", () => {
    const failure = mediaFailure(
      new DOMException("Constraint not met", "OverconstrainedError"),
      CAPTURE_ERRORS
    );

    expect(failure.message).toBe(
      "Could not start the capture: Constraint not met"
    );
  });

  it("still says something when the rejection is not an Error", () => {
    expect(mediaFailure(undefined, CAPTURE_ERRORS).message).toBe(
      "Could not start the capture."
    );
  });
});

describe(localhostUrl, () => {
  it("keeps the dev server's port and the room path, swapping only the host", () => {
    expect(localhostUrl("http://192.168.0.30:5173/r/W3P2-XQCE")).toBe(
      "http://localhost:5173/r/W3P2-XQCE"
    );
  });

  it("leaves the port out when the page uses the default one", () => {
    expect(localhostUrl("http://stream.lan/r/W3P2-XQCE")).toBe(
      "http://localhost/r/W3P2-XQCE"
    );
  });
});
