import { useId } from "react";

import { broadcast } from "@/realtime/hooks";
import type { BroadcastState } from "@/realtime/host-broadcast";
import { FRAME_RATES, RESOLUTIONS } from "@/realtime/media/tuning";
import type { Quality } from "@/realtime/media/tuning";

function resolutionLabel(resolution: Quality["resolution"]): string {
  return resolution === "source" ? "Source" : `${resolution}p`;
}

function parseResolution(value: string): Quality["resolution"] {
  return (
    RESOLUTIONS.find((resolution) => String(resolution) === value) ?? "source"
  );
}

function parseFrameRate(value: string): Quality["frameRate"] {
  return FRAME_RATES.find((frameRate) => String(frameRate) === value) ?? 60;
}

const CaptureSize = (props: { captured: MediaTrackSettings | undefined }) => {
  const { width, height, frameRate } = props.captured ?? {};

  if (width === undefined || height === undefined) {
    return null;
  }

  // Compared with the viewer's stats, this tells a small capture from an encoder that backed off.
  return (
    <p className="text-muted-foreground text-xs">
      Capturing {width}×{height}
      {frameRate === undefined ? "" : ` at up to ${Math.round(frameRate)} FPS`}
    </p>
  );
};

/** Resolution and frame-rate ceilings; changing them while live needs no new picker. */
const QualityPicker = (props: { state: BroadcastState }) => {
  const resolutionId = useId();
  const frameRateId = useId();
  const { quality } = props.state;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <span className="text-sm font-semibold">Quality</span>
        <label htmlFor={resolutionId}>Resolution</label>
        <select
          id={resolutionId}
          className="border p-1"
          value={String(quality.resolution)}
          onChange={(event) => {
            broadcast.setQuality({
              ...quality,
              resolution: parseResolution(event.currentTarget.value),
            });
          }}
        >
          {RESOLUTIONS.map((resolution) => (
            <option key={resolution} value={String(resolution)}>
              {resolutionLabel(resolution)}
            </option>
          ))}
        </select>
        <label htmlFor={frameRateId}>Frame rate</label>
        <select
          id={frameRateId}
          className="border p-1"
          value={String(quality.frameRate)}
          onChange={(event) => {
            broadcast.setQuality({
              ...quality,
              frameRate: parseFrameRate(event.currentTarget.value),
            });
          }}
        >
          {FRAME_RATES.map((frameRate) => (
            <option key={frameRate} value={String(frameRate)}>
              {frameRate} FPS
            </option>
          ))}
        </select>
      </div>
      {props.state.phase === "sharing" ? (
        <CaptureSize captured={props.state.captured} />
      ) : null}
    </div>
  );
};

export default QualityPicker;
