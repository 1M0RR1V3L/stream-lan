import { describe, expect, it, vi } from "vite-plus/test";

import {
  AUDIO_ERRORS,
  CAPTURE_ERRORS,
  VIRTUAL_AUDIO_LABEL,
  audioOf,
  captureSystemAudioWith,
  captureWarnings,
  findSystemAudioDevice,
  isSystemAudioLabel,
  localhostUrl,
  mediaFailure,
  needsAudioLabelProbe,
} from "./capture.ts";
import type {
  AudioDeviceEntry,
  SystemAudioDevices,
  SystemAudioTrack,
} from "./capture.ts";
import { encodingFor, h264First, videoConstraints } from "./tuning.ts";

function codec(mimeType: string, sdpFmtpLine?: string): RTCRtpCodec {
  return { clockRate: 90_000, mimeType, sdpFmtpLine };
}

function fakeTrack(label: string) {
  const stop = vi.fn();

  return { label, stop };
}

function fakeStream(tracks: SystemAudioTrack[]) {
  return {
    getAudioTracks: () => tracks,
    getTracks: () => tracks,
  };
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

  it("still says something when the rejection is not an Error or has an empty message", () => {
    expect(mediaFailure(undefined, CAPTURE_ERRORS).message).toBe(
      "Could not start the capture."
    );
    expect(
      mediaFailure(new DOMException("", "OverconstrainedError"), CAPTURE_ERRORS)
        .message
    ).toBe("Could not start the capture.");
    expect(
      mediaFailure(new DOMException("", "OverconstrainedError"), AUDIO_ERRORS)
        .message
    ).toMatch(/stream-lan/u);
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

describe("virtual system audio device matching", () => {
  it("matches only the stream-lan virtual device and ignores default or physical mics", () => {
    const devices: AudioDeviceEntry[] = [
      {
        deviceId: "default",
        kind: "audioinput",
        label: "Default - stream-lan",
      },
      {
        deviceId: "mic-1",
        kind: "audioinput",
        label: "HyperX Cloud III Mono",
      },
      {
        deviceId: "virt-1",
        kind: "audioinput",
        label: VIRTUAL_AUDIO_LABEL,
      },
    ];

    expect(findSystemAudioDevice(devices)?.deviceId).toBe("virt-1");
    expect(isSystemAudioLabel("stream-lan")).toBe(true);
    expect(isSystemAudioLabel("stream-lan (Virtual)")).toBe(true);
    expect(isSystemAudioLabel("HyperX Cloud III")).toBe(false);
    expect(needsAudioLabelProbe(devices)).toBe(false);
    expect(
      needsAudioLabelProbe([{ deviceId: "", kind: "audioinput", label: "" }])
    ).toBe(true);
  });
});

describe(captureSystemAudioWith, () => {
  it("never falls back to a physical microphone when stream-lan is absent", async () => {
    const probeTrack = fakeTrack("HyperX Cloud III");

    const enumerateDevices = vi
      .fn<() => Promise<AudioDeviceEntry[]>>()
      .mockResolvedValueOnce([{ deviceId: "", kind: "audioinput", label: "" }])
      .mockResolvedValueOnce([
        { deviceId: "default", kind: "audioinput", label: "HyperX Cloud III" },
        { deviceId: "mic-1", kind: "audioinput", label: "HyperX Cloud III" },
      ]);

    const getUserMedia = vi
      .fn<SystemAudioDevices<SystemAudioTrack>["getUserMedia"]>()
      .mockResolvedValueOnce(fakeStream([probeTrack]));

    await expect(
      captureSystemAudioWith({ enumerateDevices, getUserMedia })
    ).rejects.toThrow(/stream-lan/u);
    expect(probeTrack.stop).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("skips probing and opens stream-lan directly by exact deviceId when labeled", async () => {
    const systemTrack = fakeTrack(VIRTUAL_AUDIO_LABEL);

    const enumerateDevices = vi
      .fn<() => Promise<AudioDeviceEntry[]>>()
      .mockResolvedValueOnce([
        { deviceId: "mic-1", kind: "audioinput", label: "HyperX Cloud III" },
        { deviceId: "virt-42", kind: "audioinput", label: VIRTUAL_AUDIO_LABEL },
      ]);

    const getUserMedia = vi
      .fn<SystemAudioDevices<SystemAudioTrack>["getUserMedia"]>()
      .mockResolvedValueOnce(fakeStream([systemTrack]));

    const track = await captureSystemAudioWith({
      enumerateDevices,
      getUserMedia,
    });

    expect(track).toBe(systemTrack);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        autoGainControl: false,
        deviceId: { exact: "virt-42" },
        echoCancellation: false,
        noiseSuppression: false,
      },
    });
  });

  it("does not probe at all when labels are already visible and stream-lan is missing", async () => {
    const enumerateDevices = vi
      .fn<() => Promise<AudioDeviceEntry[]>>()
      .mockResolvedValueOnce([
        { deviceId: "mic-1", kind: "audioinput", label: "HyperX Cloud III" },
      ]);

    const getUserMedia =
      vi.fn<SystemAudioDevices<SystemAudioTrack>["getUserMedia"]>();

    await expect(
      captureSystemAudioWith({ enumerateDevices, getUserMedia })
    ).rejects.toThrow(/stream-lan/u);
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe("audioOf and captureWarnings", () => {
  it("reports call-echo only for non-tab browser capture audio, never for virtual system audio", () => {
    expect(audioOf(true, undefined)).toBe("system");
    expect(audioOf(false, undefined)).toBe("none");

    const monitorWithAudio = {
      getAudioTracks: () => [fakeTrack("System Audio")],
      getVideoTracks: () => [
        { getSettings: () => ({ displaySurface: "monitor" }) },
      ],
    };

    const browserWithAudio = {
      getAudioTracks: () => [fakeTrack("Tab audio")],
      getVideoTracks: () => [
        { getSettings: () => ({ displaySurface: "browser" }) },
      ],
    };

    expect(captureWarnings(monitorWithAudio)).toStrictEqual(["call-echo"]);
    expect(captureWarnings(browserWithAudio)).toStrictEqual([]);
  });
});
