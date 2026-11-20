import * as v from "valibot";

const count = v.optional(v.number());
const name = v.optional(v.string());

// Only the fields the overlay reads; every other stat in the report is dropped.
export const StatSchema = v.variant("type", [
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
    transportId: name,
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
    transportId: name,
    type: v.literal("outbound-rtp"),
  }),
  v.object({
    currentRoundTripTime: count,
    id: v.string(),
    localCandidateId: v.string(),
    nominated: v.optional(v.boolean()),
    remoteCandidateId: v.string(),
    selected: v.optional(v.boolean()),
    type: v.literal("candidate-pair"),
  }),
  v.object({
    // Chrome reports a hidden address as null rather than leaving it out.
    address: v.nullish(v.string()),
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

export type Stat = v.InferOutput<typeof StatSchema>;

export type Rtp = Extract<Stat, { type: "inbound-rtp" | "outbound-rtp" }>;

export type Pair = Extract<Stat, { type: "candidate-pair" }>;

export type Candidate = Extract<
  Stat,
  { type: "local-candidate" | "remote-candidate" }
>;
