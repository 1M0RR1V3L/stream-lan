import { videoConstraints } from "./tuning.ts";
import type { Quality } from "./tuning.ts";

/** Game favors frame rate, Text favors sharpness. */
export type ShareMode = "game" | "text";

export type CaptureWarning = "window-without-audio" | "call-echo";

export type AudioKind = "none" | "capture" | "input";

/** A failure whose message is ready to show the host. */
export class CaptureError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CaptureError";
  }
}

// Chromium options the DOM typings do not carry yet; other browsers ignore them.
interface DisplayMediaOptions extends DisplayMediaStreamOptions {
  systemAudio?: "include" | "exclude";
  surfaceSwitching?: "include" | "exclude";
  selfBrowserSurface?: "include" | "exclude";
}

// Processing meant for voice would flatten game and music audio.
const RAW_AUDIO: MediaTrackConstraints = {
  autoGainControl: false,
  echoCancellation: false,
  noiseSuppression: false,
};

// Keyed by DOMException name. Browsers report a cancelled picker and a blocked
// permission with the same NotAllowedError, so one message covers both.
export const CAPTURE_ERRORS = new Map([
  [
    "NotAllowedError",
    "Screen sharing was cancelled or blocked. Click Share screen to pick again; if no picker shows up, allow screen sharing for this site in the browser settings.",
  ],
  [
    "NotReadableError",
    "The system refused to capture the screen. On Linux, check that xdg-desktop-portal is running.",
  ],
  [
    "AbortError",
    "The system stopped the capture. On Linux, check that xdg-desktop-portal is running.",
  ],
  ["NotFoundError", "There is no screen, window, or tab to share."],
]);

export const AUDIO_ERRORS = new Map([
  [
    "NotAllowedError",
    "Microphone access was blocked. Allow it for this site in the browser settings, then try again.",
  ],
  [
    "NotFoundError",
    "No audio input was found. Set up the virtual microphone first.",
  ],
  [
    "NotReadableError",
    "That audio input is busy or unavailable. Pick another one, or check the device.",
  ],
]);

/** Turns a rejected media request into an error whose text a person can act on. */
export function mediaFailure(
  error: Error | undefined,
  messages: ReadonlyMap<string, string>
): CaptureError {
  const known = error === undefined ? undefined : messages.get(error.name);

  const fallback =
    error === undefined
      ? "Could not start the capture."
      : `Could not start the capture: ${error.message}`;

  return new CaptureError(known ?? fallback, { cause: error });
}

export function audioOf(
  keepInput: boolean,
  captured: MediaStreamTrack | undefined
): AudioKind {
  if (keepInput) {
    return "input";
  }

  return captured === undefined ? "none" : "capture";
}

export function stopAll(tracks: MediaStreamTrack[]) {
  for (const track of tracks) {
    track.stop();
  }
}

export function applyMode(track: MediaStreamTrack, mode: ShareMode) {
  track.contentHint = mode === "game" ? "motion" : "detail";
}

/** The same page served from localhost, which browsers treat as secure over plain HTTP. */
export function localhostUrl(href: string): string {
  const url = new URL(href);
  url.hostname = "localhost";

  return url.href;
}

function requireSecureContext() {
  // `navigator.mediaDevices` only exists on HTTPS or localhost (DECISIONS.md section 9).
  if (!window.isSecureContext) {
    throw new CaptureError(
      `Sharing needs a secure page. Open the app at ${localhostUrl(window.location.href)} on the machine that runs the server.`
    );
  }
}

export async function captureDisplay(
  mode: ShareMode,
  quality: Quality
): Promise<MediaStream> {
  requireSecureContext();

  const options: DisplayMediaOptions = {
    audio: RAW_AUDIO,
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
    systemAudio: "include",
    video: videoConstraints(quality),
  };

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia(options);

    for (const track of stream.getVideoTracks()) {
      applyMode(track, mode);
    }

    return stream;
  } catch (error) {
    throw mediaFailure(
      error instanceof Error ? error : undefined,
      CAPTURE_ERRORS
    );
  }
}

/** A microphone-like input, such as the Linux virtual microphone, sent as the stream's audio. */
export async function captureAudioInput(
  deviceId: string | undefined
): Promise<MediaStreamTrack> {
  requireSecureContext();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...RAW_AUDIO,
        deviceId: deviceId === undefined ? undefined : { exact: deviceId },
      },
    });

    const [track] = stream.getAudioTracks();

    if (track === undefined) {
      throw new DOMException("No audio track", "NotFoundError");
    }

    return track;
  } catch (error) {
    throw mediaFailure(
      error instanceof Error ? error : undefined,
      AUDIO_ERRORS
    );
  }
}

/** Labels are empty until the page has had microphone access once. */
export async function audioInputs(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();

  return devices.filter((device) => device.kind === "audioinput");
}

/** What the host should know about the capture they just picked (DECISIONS.md section 7). */
export function captureWarnings(stream: MediaStream): CaptureWarning[] {
  const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
  const hasAudio = stream.getAudioTracks().length > 0;

  if (!hasAudio) {
    return surface === "window" ? ["window-without-audio"] : [];
  }

  // System or tab audio carries whatever the call app plays, too.
  return surface === "browser" ? [] : ["call-echo"];
}
