import { describe, expect, it } from "vite-plus/test";

import { CAPTURE_ERRORS, localhostUrl, mediaFailure } from "./capture.ts";
import { encodingFor, h264First, videoConstraints } from "./tuning.ts";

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

describe(encodingFor, () => {
  it("gives a low preset the same bitrate room as Source, so only the network limits it", () => {
    const low = encodingFor({ frameRate: 30, resolution: 144 });
    const source = encodingFor({ frameRate: 60, resolution: "source" });

    expect(low.maxBitrate).toBe(source.maxBitrate);
  });

  it("caps frames at the host's pick", () => {
    expect(encodingFor({ frameRate: 15, resolution: 720 }).maxFramerate).toBe(
      15
    );
  });
});

describe(videoConstraints, () => {
  it("lifts any height cap for Source, so switching back restores full size", () => {
    expect(
      videoConstraints({ frameRate: 60, resolution: "source" })
    ).toStrictEqual({
      frameRate: { ideal: 60, max: 60 },
    });
  });

  it("caps the height without asking for it, so a smaller window is not upscaled", () => {
    expect(videoConstraints({ frameRate: 30, resolution: 720 })).toStrictEqual({
      frameRate: { ideal: 30, max: 30 },
      height: { max: 720 },
    });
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
