import * as v from "valibot";

export interface AudioNode {
  applicationName: string;
  clientId: number | undefined;
  description: string;
  group: string;
  id: number;
  linkGroup: string;
  mediaClass: string;
  mediaName: string;
  name: string;
  portalAppId: string;
  processBinary: string;
  virtual: boolean;
}

export interface AudioPort {
  channel: string;
  direction: "input" | "output";
  id: number;
  name: string;
  nodeId: number;
}

export interface AudioLink {
  id: number;
  inputNodeId: number;
  inputPortId: number;
  outputNodeId: number;
  outputPortId: number;
}

export interface PipeWireGraph {
  links: AudioLink[];
  nodes: AudioNode[];
  ports: AudioPort[];
}

const DumpEnvelopeSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(v.looseObject({ type: v.string() }))
);

// PipeWire's pw-dump auto-coerces spa_dict strings that look like numbers, booleans, or null.
const PropStringSchema = v.optional(
  v.pipe(
    v.union([v.string(), v.number(), v.boolean(), v.null()]),
    v.transform((value) => (value === null ? "" : String(value)))
  ),
  ""
);

const PropBooleanSchema = v.optional(
  v.pipe(
    v.union([v.boolean(), v.string(), v.number(), v.null()]),
    v.transform((value) => value === true || value === "true")
  ),
  false
);

const PropNumberSchema = v.optional(
  v.union([
    v.pipe(v.number(), v.finite()),
    v.pipe(
      v.string(),
      v.transform((value) =>
        value.trim() === "" ? Number.NaN : Number(value)
      ),
      v.finite()
    ),
  ])
);

const NodeSchema = v.looseObject({
  id: v.number(),
  info: v.looseObject({
    props: v.looseObject({
      "application.name": PropStringSchema,
      "application.process.binary": PropStringSchema,
      "client.id": PropNumberSchema,
      "media.class": PropStringSchema,
      "media.name": PropStringSchema,
      "node.description": PropStringSchema,
      "node.group": PropStringSchema,
      "node.link-group": PropStringSchema,
      "node.name": PropStringSchema,
      "node.virtual": PropBooleanSchema,
      "pipewire.access.portal.app_id": PropStringSchema,
    }),
  }),
  type: v.literal("PipeWire:Interface:Node"),
});

const PortSchema = v.looseObject({
  id: v.number(),
  info: v.looseObject({
    direction: v.picklist(["input", "output"]),
    props: v.looseObject({
      "audio.channel": PropStringSchema,
      "node.id": v.union([
        v.pipe(v.number(), v.finite()),
        v.pipe(
          v.string(),
          v.transform((value) =>
            value.trim() === "" ? Number.NaN : Number(value)
          ),
          v.finite()
        ),
      ]),
      "port.name": PropStringSchema,
    }),
  }),
  type: v.literal("PipeWire:Interface:Port"),
});

const LinkSchema = v.looseObject({
  id: v.number(),
  info: v.looseObject({
    "input-node-id": v.number(),
    "input-port-id": v.number(),
    "output-node-id": v.number(),
    "output-port-id": v.number(),
  }),
  type: v.literal("PipeWire:Interface:Link"),
});

function toAudioNode(entry: v.InferOutput<typeof NodeSchema>): AudioNode {
  const { props } = entry.info;

  return {
    applicationName: props["application.name"],
    clientId: props["client.id"],
    description: props["node.description"],
    group: props["node.group"],
    id: entry.id,
    linkGroup: props["node.link-group"],
    mediaClass: props["media.class"],
    mediaName: props["media.name"],
    name: props["node.name"],
    portalAppId: props["pipewire.access.portal.app_id"],
    processBinary: props["application.process.binary"],
    virtual: props["node.virtual"],
  };
}

function toAudioPort(entry: v.InferOutput<typeof PortSchema>): AudioPort {
  const { props } = entry.info;

  return {
    channel: props["audio.channel"],
    direction: entry.info.direction,
    id: entry.id,
    name: props["port.name"],
    nodeId: props["node.id"],
  };
}

function toAudioLink(entry: v.InferOutput<typeof LinkSchema>): AudioLink {
  return {
    id: entry.id,
    inputNodeId: entry.info["input-node-id"],
    inputPortId: entry.info["input-port-id"],
    outputNodeId: entry.info["output-node-id"],
    outputPortId: entry.info["output-port-id"],
  };
}

function parseEntry(
  item: v.InferOutput<typeof DumpEnvelopeSchema>[number],
  graph: PipeWireGraph
) {
  if (item.type === "PipeWire:Interface:Node") {
    const parsed = v.safeParse(NodeSchema, item);

    if (parsed.success) {
      graph.nodes.push(toAudioNode(parsed.output));
    }
  } else if (item.type === "PipeWire:Interface:Port") {
    const parsed = v.safeParse(PortSchema, item);

    if (parsed.success) {
      graph.ports.push(toAudioPort(parsed.output));
    }
  } else if (item.type === "PipeWire:Interface:Link") {
    const parsed = v.safeParse(LinkSchema, item);

    if (parsed.success) {
      graph.links.push(toAudioLink(parsed.output));
    }
  }
}

/** Parses `pw-dump` JSON into the nodes, ports, and links needed for routing. */
export function parsePipeWireDump(raw: string): PipeWireGraph {
  const graph: PipeWireGraph = { links: [], nodes: [], ports: [] };
  const envelope = v.safeParse(DumpEnvelopeSchema, raw);

  if (!envelope.success) {
    return graph;
  }

  for (const item of envelope.output) {
    parseEntry(item, graph);
  }

  return graph;
}
