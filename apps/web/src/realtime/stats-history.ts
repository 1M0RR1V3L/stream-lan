/** One slot per reading, oldest first; `undefined` marks a second with nothing to show. */
export interface StatsHistory {
  bitrateKbps: (number | undefined)[];
  fps: (number | undefined)[];
  jitterBufferMs: (number | undefined)[];
  rttMs: (number | undefined)[];
}

export type Series = keyof StatsHistory;

// One reading a second, so the sparkline spans the last minute.
export const HISTORY_LENGTH = 60;

export function emptyHistory(): StatsHistory {
  return { bitrateKbps: [], fps: [], jitterBufferMs: [], rttMs: [] };
}

// Missing readings keep their slot, so a freeze shows as a gap instead of old data
// sliding up to the right edge.
function append(
  values: (number | undefined)[],
  value: number | undefined
): (number | undefined)[] {
  return [...values, value].slice(-HISTORY_LENGTH);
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
 * An SVG path: the newest reading sits on the right edge, the highest one touches the
 * top, and each missing reading breaks the line.
 */
export function sparklinePath(
  values: readonly (number | undefined)[],
  size: { width: number; height: number }
): string {
  const known = values.filter((value) => value !== undefined);
  const peak = Math.max(...known, 0) || 1;
  const step = size.width / (HISTORY_LENGTH - 1);
  const last = values.length - 1;

  return values
    .flatMap((value, index) => {
      if (value === undefined) {
        return [];
      }

      const x = size.width - (last - index) * step;
      const y = size.height - (value / peak) * size.height;
      const command = values[index - 1] === undefined ? "M" : "L";

      return [`${command}${x.toFixed(1)},${y.toFixed(1)}`];
    })
    .join(" ");
}
