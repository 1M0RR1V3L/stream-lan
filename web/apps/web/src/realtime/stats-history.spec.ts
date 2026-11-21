import { describe, expect, it } from "vite-plus/test";

import {
  HISTORY_LENGTH,
  emptyHistory,
  pushHistory,
  sparklinePath,
} from "./stats-history.ts";

const reading = {
  bitrateKbps: 3000,
  fps: 60,
  jitterBufferMs: undefined,
  rttMs: 11,
};

describe(pushHistory, () => {
  it("keeps only the last minute of readings", () => {
    let history = emptyHistory();

    for (let second = 0; second < HISTORY_LENGTH + 5; second += 1) {
      history = pushHistory(history, { ...reading, fps: second });
    }

    expect(history.fps).toHaveLength(HISTORY_LENGTH);
    expect(history.fps.at(0)).toBe(5);
    expect(history.fps.at(-1)).toBe(HISTORY_LENGTH + 4);
  });

  it("keeps a slot for a second the browser did not report, so old data never looks current", () => {
    const history = pushHistory(emptyHistory(), reading);

    expect(history.jitterBufferMs).toStrictEqual([undefined]);
    expect(history.rttMs).toStrictEqual([11]);
  });
});

describe(sparklinePath, () => {
  const size = { height: 10, width: 59 };

  it("puts the newest reading on the right edge and the peak at the top", () => {
    expect(sparklinePath([5, 10], size)).toBe("M58.0,5.0 L59.0,0.0");
  });

  it("draws a flat line on the floor when every reading is zero", () => {
    expect(sparklinePath([0, 0], size)).toBe("M58.0,10.0 L59.0,10.0");
  });

  it("breaks the line where a reading is missing instead of bridging the gap", () => {
    expect(sparklinePath([10, undefined, 10], size)).toBe(
      "M57.0,0.0 M59.0,0.0"
    );
  });
});
