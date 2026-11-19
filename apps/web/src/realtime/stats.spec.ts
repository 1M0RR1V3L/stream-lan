import { describe, expect, it } from "vite-plus/test";

import { summarizeStats } from "./stats.ts";

const pair = {
  currentRoundTripTime: 0.004,
  id: "CP1",
  localCandidateId: "L1",
  nominated: true,
  remoteCandidateId: "R1",
  type: "candidate-pair",
};

function inbound(timestamp: number, bytesReceived: number) {
  return {
    bytesReceived,
    codecId: "C1",
    decoderImplementation: "ExternalDecoder",
    frameHeight: 1080,
    frameWidth: 1920,
    framesDecoded: 600,
    framesPerSecond: 60,
    id: "IV",
    jitterBufferDelay: 3,
    jitterBufferEmittedCount: 600,
    kind: "video",
    timestamp,
    totalDecodeTime: 1.2,
    type: "inbound-rtp",
  };
}

const report = [
  { id: "IA", kind: "audio", timestamp: 1000, type: "inbound-rtp" },
  inbound(2000, 1_000_000),
  { id: "C1", mimeType: "video/H264", type: "codec" },
  { id: "T1", selectedCandidatePairId: "CP1", type: "transport" },
  pair,
  { candidateType: "host", id: "L1", type: "local-candidate" },
  { candidateType: "srflx", id: "R1", type: "remote-candidate" },
  { id: "M1", kind: "video", type: "media-source" },
];

describe(summarizeStats, () => {
  it("reads the video stream, not the audio one, and the pair in use", () => {
    const { summary } = summarizeStats(report, undefined);

    expect(summary).toStrictEqual({
      bitrateKbps: undefined,
      codec: "H264",
      decodeMs: 2,
      fps: 60,
      implementation: "ExternalDecoder",
      jitterBufferMs: 5,
      packetsLost: undefined,
      resolution: "1920×1080",
      route: "direct",
      rttMs: 4,
    });
  });

  it("turns two byte counters one second apart into kilobits per second", () => {
    const first = summarizeStats([inbound(1000, 0)], undefined);
    const second = summarizeStats([inbound(2000, 1_000_000)], first.sample);

    expect(first.summary.bitrateKbps).toBeUndefined();
    expect(second.summary.bitrateKbps).toBe(8000);
  });

  it("says relay when either end of the pair goes through TURN", () => {
    const relayed = summarizeStats(
      [
        { ...pair, type: "candidate-pair" },
        { candidateType: "host", id: "L1", type: "local-candidate" },
        { candidateType: "relay", id: "R1", type: "remote-candidate" },
      ],
      undefined
    );

    expect(relayed.summary.route).toBe("relay");
  });

  it("reads the host side from outbound video", () => {
    const { summary } = summarizeStats(
      [
        {
          bytesSent: 10,
          encoderImplementation: "NVENC",
          framesPerSecond: 59,
          id: "OV",
          kind: "video",
          timestamp: 1,
          type: "outbound-rtp",
        },
      ],
      undefined
    );

    expect(summary).toMatchObject({ fps: 59, implementation: "NVENC" });
    expect(summary.decodeMs).toBeUndefined();
  });

  it("leaves every field empty before the connection reports anything", () => {
    const { summary, sample } = summarizeStats([], undefined);

    expect(sample).toBeUndefined();
    expect(Object.values(summary).every((value) => value === undefined)).toBe(
      true
    );
  });
});
