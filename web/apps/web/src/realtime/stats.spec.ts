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
    framesDropped: 3,
    framesPerSecond: 60,
    freezeCount: 1,
    id: "IV",
    jitterBufferDelay: 3,
    jitterBufferEmittedCount: 600,
    kind: "video",
    nackCount: 7,
    packetsLost: 32,
    pliCount: 2,
    timestamp,
    totalDecodeTime: 1.2,
    type: "inbound-rtp",
  };
}

// A second later: 60 more frames, which waited 1.2 s in the buffer and decoded in 0.06 s.
const oneSecondLater = {
  ...inbound(2000, 1_000_000),
  framesDecoded: 660,
  jitterBufferDelay: 4.2,
  jitterBufferEmittedCount: 660,
  totalDecodeTime: 1.26,
};

const report = [
  {
    codecId: "C2",
    id: "IA",
    kind: "audio",
    timestamp: 1000,
    type: "inbound-rtp",
  },
  inbound(2000, 1_000_000),
  { id: "C1", mimeType: "video/H264", payloadType: 102, type: "codec" },
  { id: "C2", mimeType: "audio/opus", payloadType: 111, type: "codec" },
  { id: "T1", selectedCandidatePairId: "CP1", type: "transport" },
  pair,
  {
    candidateType: "host",
    id: "L1",
    protocol: "udp",
    type: "local-candidate",
  },
  {
    address: "10.147.17.5",
    candidateType: "prflx",
    id: "R1",
    port: 50_123,
    protocol: "udp",
    type: "remote-candidate",
  },
  { id: "M1", kind: "video", type: "media-source" },
];

describe(summarizeStats, () => {
  it("reads the video stream, not the audio one, and the pair in use", () => {
    const { summary } = summarizeStats(report, undefined);

    expect(summary).toStrictEqual({
      audioCodec: "opus (111)",
      bitrateKbps: undefined,
      candidates: "host ↔ prflx · udp",
      codec: "H264 (102)",
      decodeMs: undefined,
      fps: 60,
      framesDecoded: 600,
      framesDropped: 3,
      freezeCount: 1,
      implementation: "ExternalDecoder",
      jitterBufferMs: undefined,
      nackCount: 7,
      packetsLost: 32,
      peerAddress: "10.147.17.5:50123",
      pliCount: 2,
      resolution: "1920×1080",
      route: "direct",
      rttMs: 4,
    });
  });
});

describe("summarizeStats across two readings", () => {
  it("averages the jitter buffer and decode time over the last second, not since the start", () => {
    // Lifetime averages here would be 5 ms and 2 ms; the last second alone is 20 ms and 1 ms.
    const first = summarizeStats([inbound(1000, 0)], undefined);
    const second = summarizeStats([oneSecondLater], first.sample);

    expect(second.summary.jitterBufferMs).toBeCloseTo(20);
    expect(second.summary.decodeMs).toBeCloseTo(1);
  });

  it("reports nothing for an interval in which the counters went back to zero", () => {
    const first = summarizeStats([oneSecondLater], undefined);
    const reset = summarizeStats([inbound(3000, 500)], first.sample);

    expect(reset.summary.bitrateKbps).toBeUndefined();
    expect(reset.summary.jitterBufferMs).toBeUndefined();
    expect(reset.summary.decodeMs).toBeUndefined();
  });

  it("turns two byte counters one second apart into kilobits per second", () => {
    const first = summarizeStats([inbound(1000, 0)], undefined);
    const second = summarizeStats([inbound(2000, 1_000_000)], first.sample);

    expect(first.summary.bitrateKbps).toBeUndefined();
    expect(second.summary.bitrateKbps).toBe(8000);
  });

  it("does not subtract counters across a renegotiated stream", () => {
    const first = summarizeStats([inbound(1000, 0)], undefined);

    const renegotiated = summarizeStats(
      [{ ...oneSecondLater, id: "IV2" }],
      first.sample
    );

    expect(renegotiated.summary.bitrateKbps).toBeUndefined();
    expect(renegotiated.summary.jitterBufferMs).toBeUndefined();
  });
});

describe("summarizeStats on the ICE pair", () => {
  it("reads the pair of the video's own transport, not the first one listed", () => {
    const { summary } = summarizeStats(
      [
        { ...inbound(1000, 0), transportId: "T2" },
        { id: "T1", selectedCandidatePairId: "CP-other", type: "transport" },
        { id: "T2", selectedCandidatePairId: "CP1", type: "transport" },
        { ...pair, currentRoundTripTime: 0.5, id: "CP-other" },
        ...report.slice(5),
      ],
      undefined
    );

    expect(summary.rttMs).toBe(4);
    expect(summary.peerAddress).toBe("10.147.17.5:50123");
  });

  it("brackets an IPv6 peer so the port does not read as part of it", () => {
    const { summary } = summarizeStats(
      [
        pair,
        { candidateType: "prflx", id: "L1", type: "local-candidate" },
        {
          address: "fda9:6027::69c3",
          candidateType: "host",
          id: "R1",
          port: 57_012,
          type: "remote-candidate",
        },
      ],
      undefined
    );

    expect(summary.peerAddress).toBe("[fda9:6027::69c3]:57012");
  });

  it("keeps a candidate whose address the browser hides as null", () => {
    const { summary } = summarizeStats(
      [
        pair,
        { candidateType: "host", id: "L1", type: "local-candidate" },
        {
          address: null,
          candidateType: "relay",
          id: "R1",
          type: "remote-candidate",
        },
      ],
      undefined
    );

    expect(summary.route).toBe("relay");
    expect(summary.peerAddress).toBeUndefined();
  });

  it("leaves the route unknown when an end of the pair is missing", () => {
    const { summary } = summarizeStats([pair], undefined);

    expect(summary.route).toBeUndefined();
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
});

describe("summarizeStats edge cases", () => {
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
