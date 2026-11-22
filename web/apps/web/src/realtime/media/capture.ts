import { videoConstraints } from "./tuning.ts";
import type { Quality } from "./tuning.ts";

/** Game favors frame rate, Text favors sharpness. */
export type ShareMode = "game" | "text";

export type CaptureWarning = "window-without-audio" | "call-echo";

export type AudioKind = "none" | "capture" | "system";

export type AudioDeviceEntry = Pick<
  MediaDeviceInfo,
  "deviceId" | "kind" | "label"
>;

export interface SystemAudioTrack {
  label: string;
  stop: () => void;
}

export interface SystemAudioDevices<
  TTrack extends SystemAudioTrack = MediaStreamTrack,
> {
  enumerateDevices: () => Promise<readonly AudioDeviceEntry[]>;
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<{
    getAudioTracks: () => readonly TTrack[];
    getTracks: () => readonly TTrack[];
  }>;
}

export interface CaptureStreamInfo {
  getAudioTracks: () => readonly unknown[];
  getVideoTracks: () => readonly { getSettings: () => MediaTrackSettings }[];
}

export const VIRTUAL_AUDIO_LABEL = "stream-lan";

const SYNTHETIC_DEVICE_IDS = new Set(["", "communications", "default"]);

const MISSING_VIRTUAL_AUDIO =
  'The "stream-lan" virtual system-audio device was not found. Make sure the stream-lan server is running on a Linux PipeWire host, or share a browser tab with audio instead.';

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
    'Audio device permission was blocked. Allow it so the browser can see the "stream-lan" virtual system-audio device (physical microphones are never shared).',
  ],
  ["NotFoundError", MISSING_VIRTUAL_AUDIO],
  ["OverconstrainedError", MISSING_VIRTUAL_AUDIO],
  [
    "NotReadableError",
    'The "stream-lan" virtual system-audio device is busy or unavailable.',
  ],
]);

/** Turns a rejected media request into an error whose text a person can act on. */
export function mediaFailure(
  error: Error | undefined,
  messages: ReadonlyMap<string, string>
): CaptureError {
  const known = error === undefined ? undefined : messages.get(error.name);

  const fallback =
    error === undefined || error.message === ""
      ? "Could not start the capture."
      : `Could not start the capture: ${error.message}`;

  return new CaptureError(known ?? fallback, { cause: error });
}

export function isSystemAudioLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();

  return (
    normalized === VIRTUAL_AUDIO_LABEL ||
    normalized.startsWith(`${VIRTUAL_AUDIO_LABEL} `) ||
    normalized.startsWith(`${VIRTUAL_AUDIO_LABEL} (`)
  );
}

/** Picks only the managed `stream-lan` virtual system-audio device, never a physical mic. */
export function findSystemAudioDevice(
  devices: readonly AudioDeviceEntry[]
): AudioDeviceEntry | undefined {
  return devices.find(
    (device) =>
      device.kind === "audioinput" &&
      !SYNTHETIC_DEVICE_IDS.has(device.deviceId) &&
      isSystemAudioLabel(device.label)
  );
}

/** True only when the browser has not revealed `audioinput` device labels yet. */
export function needsAudioLabelProbe(
  devices: readonly AudioDeviceEntry[]
): boolean {
  return !devices.some(
    (device) => device.kind === "audioinput" && device.label !== ""
  );
}

export function audioOf(
  keepSystem: boolean,
  captured: MediaStreamTrack | undefined
): AudioKind {
  if (keepSystem) {
    return "system";
  }

  return captured === undefined ? "none" : "capture";
}

export function stopAll(tracks: readonly Pick<MediaStreamTrack, "stop">[]) {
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

async function probeAudioPermission<TTrack extends SystemAudioTrack>(
  mediaDevices: SystemAudioDevices<TTrack>
) {
  let probe:
    | {
        getTracks: () => readonly TTrack[];
      }
    | undefined;

  try {
    probe = await mediaDevices.getUserMedia({ audio: RAW_AUDIO });
  } catch (error) {
    throw mediaFailure(
      error instanceof Error ? error : undefined,
      AUDIO_ERRORS
    );
  } finally {
    if (probe !== undefined) {
      stopAll(probe.getTracks());
    }
  }
}

async function openSystemAudioTrack<TTrack extends SystemAudioTrack>(
  mediaDevices: SystemAudioDevices<TTrack>,
  deviceId: string
): Promise<TTrack> {
  try {
    const stream = await mediaDevices.getUserMedia({
      audio: {
        ...RAW_AUDIO,
        deviceId: { exact: deviceId },
      },
    });

    const [track] = stream.getAudioTracks();

    if (track === undefined) {
      stopAll(stream.getTracks());
      throw new DOMException("No audio track", "NotFoundError");
    }

    if (track.label !== "" && !isSystemAudioLabel(track.label)) {
      stopAll(stream.getTracks());
      throw new CaptureError(MISSING_VIRTUAL_AUDIO);
    }

    return track;
  } catch (error) {
    if (error instanceof CaptureError) {
      throw error;
    }

    throw mediaFailure(
      error instanceof Error ? error : undefined,
      AUDIO_ERRORS
    );
  }
}

/** Binds strictly to the managed `stream-lan` virtual system-audio device, never a physical mic. */
export async function captureSystemAudioWith<TTrack extends SystemAudioTrack>(
  devicesApi: SystemAudioDevices<TTrack>
): Promise<TTrack> {
  const initial = await devicesApi.enumerateDevices();
  let target = findSystemAudioDevice(initial);

  if (target === undefined && needsAudioLabelProbe(initial)) {
    await probeAudioPermission(devicesApi);
    const probed = await devicesApi.enumerateDevices();
    target = findSystemAudioDevice(probed);
  }

  if (target === undefined) {
    throw new CaptureError(MISSING_VIRTUAL_AUDIO);
  }

  return await openSystemAudioTrack(devicesApi, target.deviceId);
}

/** Browser entry point for `captureSystemAudioWith`. */
export async function captureSystemAudio(): Promise<MediaStreamTrack> {
  requireSecureContext();

  return await captureSystemAudioWith(navigator.mediaDevices);
}

/** Warnings for a screen capture without added virtual system audio. */
export function videoWarnings(
  video: Pick<MediaStreamTrack, "getSettings"> | undefined
): CaptureWarning[] {
  return video?.getSettings().displaySurface === "window"
    ? ["window-without-audio"]
    : [];
}

/** What the host should know about the capture they just picked (DECISIONS.md section 7). */
export function captureWarnings(stream: CaptureStreamInfo): CaptureWarning[] {
  const [video] = stream.getVideoTracks();
  const hasAudio = stream.getAudioTracks().length > 0;

  if (!hasAudio) {
    return videoWarnings(video);
  }

  // Browser whole-screen audio carries whatever the call app plays, too.
  return video?.getSettings().displaySurface === "browser" ? [] : ["call-echo"];
}
