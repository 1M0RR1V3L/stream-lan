import * as v from "valibot";

import { emptyHistory, pushHistory } from "./stats-history.ts";
import type { StatsHistory } from "./stats-history.ts";
import { StatSchema } from "./stats-schema.ts";
import type { Candidate, Pair, Rtp, Stat } from "./stats-schema.ts";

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
  /** The RTP stream the counters belong to; a new one after renegotiation restarts them. */
  id: string;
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

type Counter = Exclude<keyof StatsSample, "at" | "bytes" | "id">;

/** Counters only subtract within one RTP stream and moving forward in time. */
function comparable(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined
): previous is StatsSample {
  return (
    sample !== undefined &&
    previous !== undefined &&
    sample.id === previous.id &&
    sample.at > previous.at
  );
}

// A counter that went down means the stream restarted; that interval says nothing.
function delta(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined,
  key: Counter | "bytes"
): number | undefined {
  const now = sample?.[key];
  const before = previous?.[key];

  return !comparable(sample, previous) ||
    now === undefined ||
    before === undefined ||
    now < before
    ? undefined
    : now - before;
}

function perFrameMs(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined,
  [total, frames]: [Counter, Counter]
): number | undefined {
  const seconds = delta(sample, previous, total);
  const emitted = delta(sample, previous, frames);

  return seconds === undefined || emitted === undefined || emitted === 0
    ? undefined
    : (seconds / emitted) * 1000;
}

function selectedPair(stats: Stat[], rtp: Rtp | undefined): Pair | undefined {
  const transports = stats.filter((stat) => stat.type === "transport");

  const transport =
    transports.find((stat) => stat.id === rtp?.transportId) ?? transports[0];

  const pairs = stats.filter((stat) => stat.type === "candidate-pair");
  const selectedId = transport?.selectedCandidatePairId;

  // Firefox has no transport stat; it flags the pair in use as selected.
  return selectedId === undefined
    ? (pairs.find((pair) => pair.selected === true) ??
        pairs.find((pair) => pair.nominated === true))
    : pairs.find((pair) => pair.id === selectedId);
}

function candidate(stats: Stat[], id: string | undefined) {
  return stats.find(
    (stat): stat is Candidate =>
      (stat.type === "local-candidate" || stat.type === "remote-candidate") &&
      stat.id === id
  );
}

// IPv6 needs brackets, or the port reads as one more group of the address.
function hostOf(address: string): string {
  return address.includes(":") ? `[${address}]` : address;
}

function describePair(
  local: Candidate,
  remote: Candidate
): Partial<StatsSummary> {
  const relayed = [local, remote].some((end) => end.candidateType === "relay");
  const address = remote.address ?? undefined;

  return {
    candidates: `${local.candidateType ?? "?"} ↔ ${remote.candidateType ?? "?"} · ${local.protocol ?? "?"}`,
    peerAddress:
      address === undefined || remote.port === undefined
        ? undefined
        : `${hostOf(address)}:${remote.port}`,
    route: relayed ? "relay" : "direct",
  };
}

function pathOf(stats: Stat[], pair: Pair | undefined): Partial<StatsSummary> {
  const local = candidate(stats, pair?.localCandidateId);
  const remote = candidate(stats, pair?.remoteCandidateId);

  // Without both ends a relay cannot be ruled out, so the route stays unknown.
  return local === undefined || remote === undefined
    ? {}
    : describePair(local, remote);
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
        id: rtp.id,
        jitterBufferDelay: inbound?.jitterBufferDelay,
        jitterBufferEmittedCount: inbound?.jitterBufferEmittedCount,
        totalDecodeTime: inbound?.totalDecodeTime,
      };
}

function bitrateKbps(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined
): number | undefined {
  const bytes = delta(sample, previous, "bytes");

  // Bytes × 8 over milliseconds is already kilobits per second.
  return bytes === undefined || sample === undefined || previous === undefined
    ? undefined
    : Math.round((bytes * 8) / (sample.at - previous.at));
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
  const pair = selectedPair(stats, video);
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
