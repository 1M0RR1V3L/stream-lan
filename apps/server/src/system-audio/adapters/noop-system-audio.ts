import type { SystemAudioCapture } from "../ports.ts";

/** Used on non-Linux hosts or when PipeWire tools are unavailable. */
export function createNoopSystemAudio(): SystemAudioCapture {
  return {
    start: () => {
      // Nothing to create outside a PipeWire host.
    },
    stop: () => {
      // Nothing to tear down.
    },
  };
}
