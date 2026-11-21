import { useId } from "react";

import { broadcast } from "@/realtime/hooks";
import { FRAME_RATES, RESOLUTIONS } from "@/realtime/media/tuning";
import type { Quality } from "@/realtime/media/tuning";

const SELECT = "border-input bg-background h-8 border px-2 text-xs";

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

/** Resolution and frame-rate ceilings; changing them while live needs no new picker. */
const QualityPicker = (props: { quality: Quality }) => {
  const resolutionId = useId();
  const frameRateId = useId();
  const { quality } = props;

  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={resolutionId}>Resolution</label>
        <select
          id={resolutionId}
          className={SELECT}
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
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={frameRateId}>Frame rate</label>
        <select
          id={frameRateId}
          className={SELECT}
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
    </div>
  );
};

export default QualityPicker;
