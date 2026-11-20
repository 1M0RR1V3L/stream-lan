/** The readings the overlay draws as sparklines, oldest first. */
export interface StatsHistory {
  bitrateKbps: number[];
  fps: number[];
  jitterBufferMs: number[];
  rttMs: number[];
}

export type Series = keyof StatsHistory;

// One reading a second, so the sparkline spans the last minute.
export const HISTORY_LENGTH = 60;

export function emptyHistory(): StatsHistory {
  return { bitrateKbps: [], fps: [], jitterBufferMs: [], rttMs: [] };
}

function append(values: number[], value: number | undefined): number[] {
  return value === undefined
    ? values
    : [...values, value].slice(-HISTORY_LENGTH);
}

export function pushHistory(
  history: StatsHistory,
  reading: Readonly<Record<Series, number | undefined>>
): StatsHistory {
  return {
    bitrateKbps: append(history.bitrateKbps, reading.bitrateKbps),
    fps: append(history.fps, reading.fps),
    jitterBufferMs: append(history.jitterBufferMs, reading.jitterBufferMs),
    rttMs: append(history.rttMs, reading.rttMs),
  };
}

/**
 * SVG polyline points: the newest reading sits on the right edge and the highest one
 * touches the top, so a short history grows in from the right like a live chart.
 */
export function sparklinePoints(
  values: readonly number[],
  size: { width: number; height: number }
): string {
  const peak = Math.max(...values, 0) || 1;
  const step = size.width / (HISTORY_LENGTH - 1);
  const last = values.length - 1;

  return values
    .map((value, index) => {
      const x = size.width - (last - index) * step;
      const y = size.height - (value / peak) * size.height;

      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
