import * as v from "valibot";

/** The numbers DECISIONS.md section 8 asks the overlay to show. */
export interface StatsSummary {
  rttMs: number | undefined;
  fps: number | undefined;
  resolution: string | undefined;
  bitrateKbps: number | undefined;
  codec: string | undefined;
  implementation: string | undefined;
  jitterBufferMs: number | undefined;
  decodeMs: number | undefined;
  packetsLost: number | undefined;
  /** "direct" unless either end of the selected ICE pair is a TURN relay. */
  route: "direct" | "relay" | undefined;
}

/** What the next reading needs to turn byte counters into a bitrate. */
export interface StatsSample {
  at: number;
  bytes: number;
}

export interface StatsReading {
  summary: StatsSummary;
  sample: StatsSample | undefined;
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
    framesPerSecond: count,
    id: v.string(),
    jitterBufferDelay: count,
    jitterBufferEmittedCount: count,
    kind: v.literal("video"),
    packetsLost: count,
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
    kind: v.literal("video"),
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
    candidateType: name,
    id: v.string(),
    type: v.picklist(["local-candidate", "remote-candidate"]),
  }),
  v.object({
    id: v.string(),
    selectedCandidatePairId: name,
    type: v.literal("transport"),
  }),
  v.object({ id: v.string(), mimeType: v.string(), type: v.literal("codec") }),
]);

type Stat = v.InferOutput<typeof StatSchema>;

type Rtp = Extract<Stat, { type: "inbound-rtp" | "outbound-rtp" }>;

type Pair = Extract<Stat, { type: "candidate-pair" }>;

function perFrameMs(
  total: number | undefined,
  frames: number | undefined
): number | undefined {
  return total === undefined || frames === undefined || frames === 0
    ? undefined
    : (total / frames) * 1000;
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

function routeOf(stats: Stat[], pair: Pair | undefined): StatsSummary["route"] {
  const ends = stats.filter(
    (stat) =>
      (stat.type === "local-candidate" || stat.type === "remote-candidate") &&
      (stat.id === pair?.localCandidateId ||
        stat.id === pair?.remoteCandidateId)
  );

  const relayed = ends.some(
    (end) => "candidateType" in end && end.candidateType === "relay"
  );

  const route = relayed ? "relay" : "direct";

  return pair === undefined ? undefined : route;
}

function sampleOf(rtp: Rtp | undefined): StatsSample | undefined {
  const bytes =
    rtp?.type === "inbound-rtp" ? rtp.bytesReceived : rtp?.bytesSent;

  return rtp === undefined || bytes === undefined
    ? undefined
    : { at: rtp.timestamp, bytes };
}

function bitrateKbps(
  sample: StatsSample | undefined,
  previous: StatsSample | undefined
): number | undefined {
  const elapsedMs =
    sample === undefined || previous === undefined
      ? 0
      : sample.at - previous.at;

  // Bytes × 8 over milliseconds is already kilobits per second.
  return sample === undefined || previous === undefined || elapsedMs <= 0
    ? undefined
    : Math.round(((sample.bytes - previous.bytes) * 8) / elapsedMs);
}

function decoding(rtp: Rtp | undefined): Partial<StatsSummary> {
  if (rtp?.type !== "inbound-rtp") {
    return { implementation: rtp?.encoderImplementation };
  }

  return {
    decodeMs: perFrameMs(rtp.totalDecodeTime, rtp.framesDecoded),
    implementation: rtp.decoderImplementation,
    jitterBufferMs: perFrameMs(
      rtp.jitterBufferDelay,
      rtp.jitterBufferEmittedCount
    ),
    packetsLost: rtp.packetsLost,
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

  const rtp = stats.find(
    (stat): stat is Rtp =>
      stat.type === "inbound-rtp" || stat.type === "outbound-rtp"
  );

  const codec = stats.find(
    (stat) => stat.type === "codec" && stat.id === rtp?.codecId
  );

  const pair = selectedPair(stats);
  const sample = sampleOf(rtp);
  const rtt = pair?.currentRoundTripTime;
  const width = rtp?.frameWidth;
  const height = rtp?.frameHeight;

  return {
    sample,
    summary: {
      bitrateKbps: bitrateKbps(sample, previous),
      codec:
        codec && "mimeType" in codec
          ? codec.mimeType.replace("video/", "")
          : undefined,
      decodeMs: undefined,
      fps: rtp?.framesPerSecond,
      implementation: undefined,
      jitterBufferMs: undefined,
      packetsLost: undefined,
      resolution:
        width === undefined || height === undefined
          ? undefined
          : `${width}×${height}`,
      route: routeOf(stats, pair),
      rttMs: rtt === undefined ? undefined : rtt * 1000,
      ...decoding(rtp),
    },
  };
}

/** A reader that remembers its last sample, so each call can report a bitrate. */
export function statsReader(connection: RTCPeerConnection) {
  let previous: StatsSample | undefined;

  return async (): Promise<StatsSummary> => {
    const report = await connection.getStats();
    const entries: Iterable<object> = report.values();
    const reading = summarizeStats(entries, previous);

    previous = reading.sample;

    return reading.summary;
  };
}
