import { Button } from "@stream-lan/ui/components/button";
import { MonitorOff, MonitorUp } from "lucide-react";

import { broadcast, useBroadcast } from "@/realtime/hooks";
import type { BroadcastState } from "@/realtime/host-broadcast";
import type { CaptureWarning, ShareMode } from "@/realtime/media/capture";

import AudioSource from "./audio-source";
import QualityPicker from "./quality-picker";

const MODES: [ShareMode, string, string][] = [
  ["game", "Game", "smooth motion, softer text"],
  ["text", "Text", "sharp text, fewer frames"],
];

const WARNINGS: Record<CaptureWarning, string> = {
  "call-echo":
    "In a call with your viewers (Discord or similar)? They will hear it twice: once from the call and once from your stream. Share a tab instead of the whole screen, or mute the call for this stream.",
  "window-without-audio":
    "Sharing a single window does not capture its audio. Share a tab or the entire screen, or add an audio source below.",
};

const ModePicker = (props: { mode: ShareMode }) => (
  <fieldset className="flex flex-wrap gap-4 text-xs">
    <legend className="mb-1.5 text-sm font-semibold">Mode</legend>
    {MODES.map(([mode, label, hint]) => (
      <label key={mode} className="flex items-center gap-1.5">
        <input
          type="radio"
          name="share-mode"
          checked={props.mode === mode}
          onChange={() => {
            broadcast.setMode(mode);
          }}
        />
        <strong>{label}</strong>
        <span className="text-muted-foreground">{hint}</span>
      </label>
    ))}
  </fieldset>
);

const ShareButtons = (props: { state: BroadcastState }) => {
  const sharing = props.state.phase === "sharing";

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        disabled={props.state.phase === "picking"}
        onClick={() => {
          broadcast.share();
        }}
      >
        <MonitorUp /> {sharing ? "Switch source" : "Share screen"}
      </Button>
      {sharing ? (
        <Button
          variant="outline"
          onClick={() => {
            broadcast.stop();
          }}
        >
          <MonitorOff /> Stop sharing
        </Button>
      ) : null}
    </div>
  );
};

/** Everything the host does with the capture: pick it, swap it, stop it, add audio. */
const ShareControls = () => {
  const state = useBroadcast();
  const needsAudio = state.phase === "sharing" && state.audio !== "capture";

  return (
    <section className="flex flex-col gap-4">
      <ModePicker mode={state.mode} />
      <QualityPicker state={state} />
      <ShareButtons state={state} />
      {state.error === undefined ? null : (
        <p role="alert" className="text-destructive max-w-md text-xs">
          {state.error}
        </p>
      )}
      {state.warnings.map((warning) => (
        <p
          key={warning}
          role="note"
          className="max-w-md border-l-2 border-amber-500 pl-2 text-xs"
        >
          {WARNINGS[warning]}
        </p>
      ))}
      {needsAudio ? <AudioSource state={state} /> : null}
    </section>
  );
};

export default ShareControls;
