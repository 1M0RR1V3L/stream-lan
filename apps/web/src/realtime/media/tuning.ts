import type { ShareMode } from "./capture.ts";

// Without an explicit frame rate Chrome tends to capture screens at 30 FPS.
export const MAX_FRAMERATE = 60;

// 1080p60 per viewer in DECISIONS.md section 6; the browser's screen-share default is far lower.
export const MAX_BITRATE_BPS = 8_000_000;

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

/** Bitrate ceiling, frame rate, and what to give up first when the encoder falls behind. */
export async function tuneVideoSender(sender: RTCRtpSender, mode: ShareMode) {
  const parameters = sender.getParameters();

  for (const encoding of parameters.encodings) {
    encoding.maxBitrate = MAX_BITRATE_BPS;
    encoding.maxFramerate = MAX_FRAMERATE;
  }

  // Game drops resolution to keep motion smooth; Text keeps letters sharp and drops frames.
  parameters.degradationPreference =
    mode === "game" ? "maintain-framerate" : "maintain-resolution";

  await sender.setParameters(parameters);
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
