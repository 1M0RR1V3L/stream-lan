import * as v from "valibot";

import { emptyHistory, pushHistory } from "./stats-history.ts";
import type { StatsHistory } from "./stats-history.ts";

/** The numbers DECISIONS.md section 8 asks the overlay to show. */
export interface StatsSummary {
  rttMs: number | undefined;
  fps: number | undefined;
  resolution: string | undefined;
  bitrateKbps: number | undefined;
  codec: string | undefined;
  audioCodec: string | undefined;
  implementation: string | undefined;
  /** Averaged over the last reading only; lifetime averages hide what happens now. */
  jitterBufferMs: number | undefined;
  decodeMs: number | undefined;
  packetsLost: number | undefined;
  framesDecoded: number | undefined;
  framesDropped: number | undefined;
  freezeCount: number | undefined;
  nackCount: number | undefined;
  pliCount: number | undefined;
  /** "direct" unless either end of the selected ICE pair is a TURN relay. */
  route: "direct" | "relay" | undefined;
  /** The other end of the pair in use, for checking the ZeroTier path by eye. */
  peerAddress: string | undefined;
  candidates: string | undefined;
}

/** The cumulative counters the next reading turns into per-interval numbers. */
export interface StatsSample {
  at: number;
  bytes: number;
  jitterBufferDelay: number | undefined;
  jitterBufferEmittedCount: number | undefined;
  totalDecodeTime: number | undefined;
  framesDecoded: number | undefined;
}

export interface StatsReading {
  summary: StatsSummary;
  sample: StatsSample | undefined;
}

export interface StatsView {
  summary: StatsSummary;
  history: StatsHistory;
}

const count = v.optional(v.number());
const name = v.optional(v.string());

// Only the fields the overlay reads; every other stat in the report is dropped.
const StatSchema = v.variant("type", [
  v.object({
    bytesReceived: count,
    codecId: name,
    decoderImplementation: name,
    frameHeight: count,
    frameWidth: count,
    framesDecoded: count,
    framesDropped: count,
    framesPerSecond: count,
    freezeCount: count,
    id: v.string(),
    jitterBufferDelay: count,
    jitterBufferEmittedCount: count,
    kind: v.picklist(["audio", "video"]),
    nackCount: count,
    packetsLost: count,
    pliCount: count,
    timestamp: v.number(),
    totalDecodeTime: count,
    type: v.literal("inbound-rtp"),
  }),
  v.object({
    bytesSent: count,
    codecId: name,
    encoderImplementation: name,
    frameHeight: count,
    frameWidth: count,
    framesPerSecond: count,
    id: v.string(),
    kind: v.picklist(["audio", "video"]),
    timestamp: v.number(),
    type: v.literal("outbound-rtp"),
  }),
  v.object({
    currentRoundTripTime: count,
    id: v.string(),
    localCandidateId: v.string(),
    nominated: v.optional(v.boolean()),
    remoteCandidateId: v.string(),
    type: v.literal("candidate-pair"),
  }),
  v.object({
    address: name,
    candidateType: name,
    id: v.string(),
    port: count,
    protocol: name,
    type: v.picklist(["local-candidate", "remote-candidate"]),
  }),
  v.object({
    id: v.string(),
    selectedCandidatePairId: name,
    type: v.literal("transport"),
  }),
  v.object({
    id: v.string(),
    mimeType: v.string(),
    payloadType: count,
    type: v.literal("codec"),
  }),
]);

type Stat = v.InferOutput<typeof StatSchema>;

type Rtp = Extract<Stat, { type: "inbound-rtp" | "outbound-rtp" }>;

type Pair = Extract<Stat, { type: "candidate-pair" }>;

type Candidate = Extract<
  Stat,
  { type: "local-candidate" | "remote-candidate" }
>;

type Counter = Exclude<keyof StatsSample, "at" | "bytes">;

function delta(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined,
  key: Counter
): number | undefined {
  const now = sample?.[key];
  const before = previous?.[key];

  return now === undefined || before === undefined ? undefined : now - before;
}

// A non-positive frame delta means the counters reset with a new stream; skip it.
function perFrameMs(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined,
  [total, frames]: [Counter, Counter]
): number | undefined {
  const seconds = delta(sample, previous, total);
  const emitted = delta(sample, previous, frames);

  return seconds === undefined || emitted === undefined || emitted <= 0
    ? undefined
    : (seconds / emitted) * 1000;
}

function selectedPair(stats: Stat[]): Pair | undefined {
  const transport = stats.find((stat) => stat.type === "transport");
  const pairs = stats.filter((stat) => stat.type === "candidate-pair");
  const selectedId = transport?.selectedCandidatePairId;

  // Firefox has no transport stat; it marks the pair in use as nominated.
  return selectedId === undefined
    ? pairs.find((pair) => pair.nominated === true)
    : pairs.find((pair) => pair.id === selectedId);
}

function candidate(stats: Stat[], id: string | undefined) {
  return stats.find(
    (stat): stat is Candidate =>
      (stat.type === "local-candidate" || stat.type === "remote-candidate") &&
      stat.id === id
  );
}

function pathOf(stats: Stat[], pair: Pair | undefined): Partial<StatsSummary> {
  const local = candidate(stats, pair?.localCandidateId);
  const remote = candidate(stats, pair?.remoteCandidateId);
  const relayed = [local, remote].some((end) => end?.candidateType === "relay");
  const known = remote?.address !== undefined && remote.port !== undefined;
  const route = relayed ? "relay" : "direct";

  return {
    candidates:
      local === undefined || remote === undefined
        ? undefined
        : `${local.candidateType} ↔ ${remote.candidateType} · ${local.protocol}`,
    peerAddress: known ? `${remote.address}:${remote.port}` : undefined,
    route: pair === undefined ? undefined : route,
  };
}

function codecOf(stats: Stat[], rtp: Rtp | undefined): string | undefined {
  const codec = stats.find(
    (stat) => stat.type === "codec" && stat.id === rtp?.codecId
  );

  if (codec?.type !== "codec") {
    return undefined;
  }

  const label = codec.mimeType.replace(/^(?:video|audio)\//u, "");

  return codec.payloadType === undefined
    ? label
    : `${label} (${codec.payloadType})`;
}

function sampleOf(rtp: Rtp | undefined): StatsSample | undefined {
  if (rtp === undefined) {
    return undefined;
  }

  const inbound = rtp.type === "inbound-rtp" ? rtp : undefined;
  const bytes = rtp.type === "inbound-rtp" ? rtp.bytesReceived : rtp.bytesSent;

  return bytes === undefined
    ? undefined
    : {
        at: rtp.timestamp,
        bytes,
        framesDecoded: inbound?.framesDecoded,
        jitterBufferDelay: inbound?.jitterBufferDelay,
        jitterBufferEmittedCount: inbound?.jitterBufferEmittedCount,
        totalDecodeTime: inbound?.totalDecodeTime,
      };
}

function bitrateKbps(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined
): number | undefined {
  const elapsedMs =
    sample === undefined || previous === undefined
      ? 0
      : sample.at - previous.at;

  const bytes =
    sample === undefined || previous === undefined
      ? -1
      : sample.bytes - previous.bytes;

  // Bytes × 8 over milliseconds is already kilobits per second.
  return elapsedMs <= 0 || bytes < 0
    ? undefined
    : Math.round((bytes * 8) / elapsedMs);
}

function receiving(rtp: Rtp | undefined): Partial<StatsSummary> {
  if (rtp?.type !== "inbound-rtp") {
    return { implementation: rtp?.encoderImplementation };
  }

  return {
    framesDecoded: rtp.framesDecoded,
    framesDropped: rtp.framesDropped,
    freezeCount: rtp.freezeCount,
    implementation: rtp.decoderImplementation,
    nackCount: rtp.nackCount,
    packetsLost: rtp.packetsLost,
    pliCount: rtp.pliCount,
  };
}

function streams(stats: Stat[]) {
  const rtps = stats.filter(
    (stat): stat is Rtp =>
      stat.type === "inbound-rtp" || stat.type === "outbound-rtp"
  );

  return {
    audio: rtps.find((rtp) => rtp.kind === "audio"),
    video: rtps.find((rtp) => rtp.kind === "video"),
  };
}

/** Reads one `getStats()` report, inbound (viewer) or outbound (host) video alike. */
export function summarizeStats(
  report: Iterable<object>,
  previous: StatsSample | undefined
): StatsReading {
  const stats = [...report].flatMap((entry) => {
    const parsed = v.safeParse(StatSchema, entry);

    return parsed.success ? [parsed.output] : [];
  });

  const { audio, video } = streams(stats);
  const pair = selectedPair(stats);
  const sample = sampleOf(video);
  const rtt = pair?.currentRoundTripTime;
  const width = video?.frameWidth;
  const height = video?.frameHeight;

  return {
    sample,
    summary: {
      audioCodec: codecOf(stats, audio),
      bitrateKbps: bitrateKbps(sample, previous),
      candidates: undefined,
      codec: codecOf(stats, video),
      decodeMs: perFrameMs(sample, previous, [
        "totalDecodeTime",
        "framesDecoded",
      ]),
      fps: video?.framesPerSecond,
      framesDecoded: undefined,
      framesDropped: undefined,
      freezeCount: undefined,
      implementation: undefined,
      jitterBufferMs: perFrameMs(sample, previous, [
        "jitterBufferDelay",
        "jitterBufferEmittedCount",
      ]),
      nackCount: undefined,
      packetsLost: undefined,
      peerAddress: undefined,
      pliCount: undefined,
      resolution:
        width === undefined || height === undefined
          ? undefined
          : `${width}×${height}`,
      route: undefined,
      rttMs: rtt === undefined ? undefined : rtt * 1000,
      ...receiving(video),
      ...pathOf(stats, pair),
    },
  };
}

/** A reader that remembers its last sample and the last minute of readings. */
export function statsReader(connection: RTCPeerConnection) {
  let previous: StatsSample | undefined;
  let history = emptyHistory();

  return async (): Promise<StatsView> => {
    const report = await connection.getStats();
    const entries: Iterable<object> = report.values();
    const reading = summarizeStats(entries, previous);

    previous = reading.sample;
    history = pushHistory(history, reading.summary);

    return { history, summary: reading.summary };
  };
}
