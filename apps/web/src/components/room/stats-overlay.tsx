import type { StatsSummary } from "@/realtime/stats";

function fixed(value: number | undefined, unit: string): string | undefined {
  return value === undefined ? undefined : `${value.toFixed(0)} ${unit}`;
}

function rows(stats: StatsSummary): [string, string | undefined][] {
  return [
    ["RTT", fixed(stats.rttMs, "ms")],
    ["FPS", fixed(stats.fps, "")],
    ["Resolution", stats.resolution],
    ["Bitrate", fixed(stats.bitrateKbps, "kbps")],
    ["Codec", stats.codec],
    ["Decoder", stats.implementation],
    ["Jitter buffer", fixed(stats.jitterBufferMs, "ms")],
    ["Decode", fixed(stats.decodeMs, "ms/frame")],
    ["Packets lost", stats.packetsLost?.toString()],
    ["Route", stats.route],
  ];
}

const StatsOverlay = (props: { stats: StatsSummary }) => (
  <dl className="absolute top-2 left-2 grid grid-cols-[auto_auto] gap-x-3 bg-black/70 p-2 font-mono text-[11px] text-white">
    {rows(props.stats).map(([label, value]) => (
      <div key={label} className="contents">
        <dt className="text-white/60">{label}</dt>
        <dd>{value ?? "–"}</dd>
      </div>
    ))}
  </dl>
);

export default StatsOverlay;
