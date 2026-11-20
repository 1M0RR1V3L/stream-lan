import { Button } from "@stream-lan/ui/components/button";
import { X } from "lucide-react";

import type { StatsView } from "@/realtime/stats";
import { sparklinePath } from "@/realtime/stats-history";
import type { Series } from "@/realtime/stats-history";

const SPARKLINE = { height: 12, width: 72 };

interface Row {
  label: string;
  value: string | undefined;
  series?: Series;
}

function fixed(
  value: number | undefined,
  unit: string,
  digits = 0
): string | undefined {
  return value === undefined ? undefined : `${value.toFixed(digits)} ${unit}`;
}

function joined(parts: (string | undefined)[], separator: string) {
  const known = parts.filter((part) => part !== undefined);

  return known.length === 0 ? undefined : known.join(separator);
}

function counted(value: number | undefined, unit: string) {
  return value === undefined ? undefined : `${value} ${unit}`;
}

function rows(view: StatsView): Row[] {
  const { summary } = view;

  return [
    {
      label: "Codecs",
      value: joined([summary.codec, summary.audioCodec], " / "),
    },
    {
      label: "Current res",
      value: joined([summary.resolution, fixed(summary.fps, "fps")], " @ "),
    },
    { label: "Decoder", value: summary.implementation },
    {
      label: "Frames",
      value: joined(
        [
          counted(summary.framesDecoded, "decoded"),
          counted(summary.framesDropped, "dropped"),
          counted(summary.freezeCount, "freezes"),
        ],
        " · "
      ),
    },
    {
      label: "Connection",
      series: "bitrateKbps",
      value: fixed(summary.bitrateKbps, "kbps"),
    },
    { label: "Round trip", series: "rttMs", value: fixed(summary.rttMs, "ms") },
    {
      label: "Jitter buffer",
      series: "jitterBufferMs",
      value: fixed(summary.jitterBufferMs, "ms"),
    },
    { label: "Frame rate", series: "fps", value: fixed(summary.fps, "fps") },
    { label: "Decode", value: fixed(summary.decodeMs, "ms/frame", 1) },
    {
      label: "Network",
      value: joined(
        [
          counted(summary.packetsLost, "lost"),
          counted(summary.nackCount, "NACK"),
          counted(summary.pliCount, "PLI"),
        ],
        " · "
      ),
    },
    {
      label: "Route",
      value: joined([summary.route, summary.peerAddress], " · "),
    },
    { label: "Candidates", value: summary.candidates },
    { label: "Date", value: new Date().toLocaleString() },
  ];
}

const Sparkline = (props: { values: readonly (number | undefined)[] }) => (
  <svg
    aria-hidden="true"
    className="shrink-0 text-sky-400"
    height={SPARKLINE.height}
    viewBox={`0 0 ${SPARKLINE.width} ${SPARKLINE.height}`}
    width={SPARKLINE.width}
  >
    <path
      d={sparklinePath(props.values, SPARKLINE)}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
  </svg>
);

/** "Stats for nerds": one row per number, a sparkline beside the ones that move. */
const StatsOverlay = (props: { view: StatsView; onClose: () => void }) => (
  <section
    aria-label="Stats for nerds"
    className="absolute top-2 left-2 max-w-[calc(100%-1rem)] bg-black/75 p-3 pr-9 font-mono text-[11px] text-white"
  >
    <Button
      aria-label="Close stats"
      className="absolute top-1 right-1 text-white hover:text-white"
      size="icon-xs"
      variant="ghost"
      onClick={props.onClose}
    >
      <X />
    </Button>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
      {rows(props.view).map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-right font-semibold text-white/70">
            {row.label}
          </dt>
          <dd className="flex items-center gap-2 truncate">
            {row.series === undefined ? null : (
              <Sparkline values={props.view.history[row.series]} />
            )}
            {row.value ?? "–"}
          </dd>
        </div>
      ))}
    </dl>
  </section>
);

export default StatsOverlay;
