import { Button } from "@stream-lan/ui/components/button";
import { Monitor, MonitorOff, MonitorUp } from "lucide-react";

import PanelCard from "@/components/panel-card";
import { broadcast, useBroadcast } from "@/realtime/hooks";
import type { BroadcastState } from "@/realtime/host-broadcast";
import type { CaptureWarning, ShareMode } from "@/realtime/media/capture";

import AudioSource from "./audio-source";
import QualityPicker from "./quality-picker";

const MODES: [ShareMode, string, string][] = [
  ["game", "Game", "Smooth motion, softer text"],
  ["text", "Text", "Sharp text, fewer frames"],
];

const WARNINGS: Record<CaptureWarning, string> = {
  "call-echo":
    "In a call with your viewers (Discord or similar)? Browser whole-screen audio captures everything you hear, so they will hear the call twice. Share a tab instead, or use the Linux virtual system-audio device which excludes call apps.",
  "window-without-audio":
    "Sharing a single window does not capture its audio. Share a tab or the entire screen, or add system audio below.",
};

// Compared with the viewer's stats, this tells a small capture from an encoder that backed off.
function captureLabel(captured: MediaTrackSettings | undefined): string {
  const { width, height, frameRate } = captured ?? {};

  if (width === undefined || height === undefined) {
    return "";
  }

  return frameRate === undefined
    ? `${width}×${height}`
    : `${width}×${height} · up to ${Math.round(frameRate)} FPS`;
}

// Only the screen's badge pulses; a second ping on the same page competes for the eye.
export const LiveDot = (props: { still?: boolean }) => (
  <span aria-hidden className="relative flex size-2">
    {props.still === true ? null : (
      <span className="absolute inline-flex size-full rounded-full bg-red-500 opacity-60 motion-safe:animate-ping" />
    )}
    <span className="relative inline-flex size-2 rounded-full bg-red-500" />
  </span>
);

const IdleScreen = (props: { picking: boolean }) => (
  <div className="flex aspect-video flex-col items-center justify-center gap-4 border border-dashed p-4 text-center">
    <Monitor
      aria-hidden
      className="text-muted-foreground size-10"
      strokeWidth={1.25}
    />
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium">Nothing on screen yet</p>
      <p className="text-muted-foreground text-xs">
        Pick a tab, a window, or your whole screen.
      </p>
    </div>
    <Button
      size="lg"
      disabled={props.picking}
      onClick={() => {
        broadcast.share();
      }}
    >
      <MonitorUp /> Share screen
    </Button>
  </div>
);

// ponytail: no local preview. A muted <video> on the capture track would add one, but a
// shared screen that includes this tab would mirror itself.
const LiveScreen = (props: { state: BroadcastState }) => {
  const capture = captureLabel(props.state.captured);

  return (
    <div className="relative flex aspect-video items-center justify-center overflow-hidden border bg-[linear-gradient(135deg,oklch(0.3_0.05_260),oklch(0.2_0.03_300))] p-4">
      <span className="absolute top-3 left-3 flex items-center gap-1.5 bg-black/60 px-2 py-1 text-xs font-medium text-white">
        <LiveDot /> Live
      </span>
      {capture === "" ? null : (
        <span className="absolute top-3 right-3 bg-black/60 px-2 py-1 font-mono text-xs text-white">
          {capture}
        </span>
      )}
      <p className="text-sm text-white/70">Your viewers see what you picked.</p>
      <div className="absolute inset-x-0 bottom-0 flex justify-center gap-2 bg-linear-to-t from-black/70 p-4">
        <Button
          variant="outline"
          disabled={props.state.phase === "picking"}
          onClick={() => {
            broadcast.share();
          }}
        >
          <MonitorUp /> Switch source
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            broadcast.stop();
          }}
        >
          <MonitorOff /> Stop sharing
        </Button>
      </div>
    </div>
  );
};

/** The capture front and center: pick it, swap it, stop it, and what went wrong with it. */
export const ShareStage = () => {
  const state = useBroadcast();
  const needsAudio = state.phase === "sharing" && state.audio !== "capture";

  return (
    <div className="flex flex-col gap-3">
      {state.phase === "sharing" ? (
        <LiveScreen state={state} />
      ) : (
        <IdleScreen picking={state.phase === "picking"} />
      )}
      {state.error === undefined ? null : (
        <p role="alert" className="text-destructive text-xs">
          {state.error}
        </p>
      )}
      {state.warnings.map((warning) => (
        <p
          key={warning}
          role="note"
          className="border-l-2 border-amber-500 pl-2 text-xs"
        >
          {WARNINGS[warning]}
        </p>
      ))}
      {needsAudio ? <AudioSource state={state} /> : null}
    </div>
  );
};

const ModePicker = (props: { mode: ShareMode }) => (
  <fieldset>
    <legend className="mb-1.5">Mode</legend>
    <div className="flex border">
      {MODES.map(([mode, label, hint]) => (
        <label
          key={mode}
          className="has-checked:bg-muted has-checked:text-foreground text-muted-foreground has-focus-visible:ring-ring flex flex-1 cursor-pointer flex-col gap-0.5 px-3 py-1.5 not-first:border-l has-focus-visible:ring-1"
        >
          <input
            type="radio"
            name="share-mode"
            className="sr-only"
            checked={props.mode === mode}
            onChange={() => {
              broadcast.setMode(mode);
            }}
          />
          <span className="font-medium">{label}</span>
          <span className="text-muted-foreground">{hint}</span>
        </label>
      ))}
    </div>
  </fieldset>
);

/** Mode and quality ceilings; both reach a running capture without a new picker. */
export const StreamSettings = () => {
  const state = useBroadcast();

  return (
    <PanelCard
      title="Stream settings"
      aside={
        state.phase === "sharing" ? (
          <span className="text-muted-foreground text-xs">Applies live</span>
        ) : null
      }
    >
      <div className="grid gap-3 text-xs sm:grid-cols-[3fr_2fr]">
        <ModePicker mode={state.mode} />
        <QualityPicker quality={state.quality} />
      </div>
    </PanelCard>
  );
};
