import type { ShareMode } from "./capture.ts";

export const RESOLUTIONS = [720, 1080, 1440, "source"] as const;

export const FRAME_RATES = [15, 30, 60] as const;

/** Ceilings the host picks; the capture never scales up past its source. */
export interface Quality {
  resolution: (typeof RESOLUTIONS)[number];
  frameRate: (typeof FRAME_RATES)[number];
}

// Without an explicit frame rate Chrome tends to capture screens at 30 FPS.
export const DEFAULT_QUALITY: Quality = { frameRate: 60, resolution: "source" };

// 1080p60 at ~8 Mbps per viewer (DECISIONS.md section 6), scaled by pixels per second,
// so a larger source is not starved into a lower resolution by a fixed ceiling.
const BITS_PER_PIXEL = 8_000_000 / (1920 * 1080 * 60);

export interface VideoEncoding {
  maxBitrate: number;
  maxFramerate: number;
}

export function videoConstraints(quality: Quality): MediaTrackConstraints {
  const frameRate = { ideal: quality.frameRate, max: quality.frameRate };

  // `max` alone keeps the aspect ratio and never upscales a smaller window.
  return quality.resolution === "source"
    ? { frameRate }
    : { frameRate, height: { max: quality.resolution } };
}

/** The sender's ceilings for the size the capture actually delivers. */
export function encodingFor(
  size: { width?: number; height?: number },
  quality: Quality
): VideoEncoding {
  // Before the capture reports a size, budget for 1080p.
  const pixels = (size.width ?? 1920) * (size.height ?? 1080);

  return {
    maxBitrate: Math.round(pixels * quality.frameRate * BITS_PER_PIXEL),
    maxFramerate: quality.frameRate,
  };
}

/** H.264 first, so the GPU encoder is likely; the rest stay as fallbacks. */
export function h264First(codecs: readonly RTCRtpCodec[]): RTCRtpCodec[] {
  const h264 = codecs.filter((codec) => codec.mimeType === "video/H264");
  const rest = codecs.filter((codec) => codec.mimeType !== "video/H264");

  return [...h264, ...rest];
}

export function preferH264(transceiver: RTCRtpTransceiver) {
  const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs;

  if (codecs !== undefined && "setCodecPreferences" in transceiver) {
    transceiver.setCodecPreferences(h264First(codecs));
  }
}

// setParameters rejects a call whose getParameters snapshot another call already
// replaced, so calls on one sender run one after another.
const tuning = new WeakMap<RTCRtpSender, Promise<void>>();

async function applyTuning(
  sender: RTCRtpSender,
  mode: ShareMode,
  target: VideoEncoding
) {
  const parameters = sender.getParameters();

  for (const encoding of parameters.encodings) {
    encoding.maxBitrate = target.maxBitrate;
    encoding.maxFramerate = target.maxFramerate;
  }

  // Game drops resolution to keep motion smooth; Text keeps letters sharp and drops frames.
  parameters.degradationPreference =
    mode === "game" ? "maintain-framerate" : "maintain-resolution";

  await sender.setParameters(parameters);
}

async function afterPrevious(
  previous: Promise<void> | undefined,
  run: () => Promise<void>
) {
  try {
    await previous;
  } catch {
    // The earlier call's failure belongs to its own caller.
  }

  await run();
}

/** Bitrate ceiling, frame rate, and what to give up first when the encoder falls behind. */
export async function tuneVideoSender(
  sender: RTCRtpSender,
  mode: ShareMode,
  target: VideoEncoding
): Promise<void> {
  const next = afterPrevious(tuning.get(sender), async () => {
    await applyTuning(sender, mode, target);
  });

  tuning.set(sender, next);

  await next;
}

/** Plays frames as soon as they decode: the biggest single latency win on a LAN. */
export function tuneReceiver(receiver: RTCRtpReceiver) {
  if ("jitterBufferTarget" in receiver) {
    receiver.jitterBufferTarget = 0;
  } else if ("playoutDelayHint" in receiver) {
    // Older Chromium name for the same knob.
    Reflect.set(receiver, "playoutDelayHint", 0);
  }
}
