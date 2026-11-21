import type {
  AudioLink,
  AudioNode,
  AudioPort,
  PipeWireGraph,
} from "./pipewire-dump.ts";

export { parsePipeWireDump } from "./pipewire-dump.ts";

export type {
  AudioLink,
  AudioNode,
  AudioPort,
  PipeWireGraph,
} from "./pipewire-dump.ts";

export const VIRTUAL_SOURCE_NAME = "stream-lan";
export const VIRTUAL_CAPTURE_NAME = "stream-lan-capture";
export const VIRTUAL_CAPTURE_DESCRIPTION = "stream-lan capture";

export const DEFAULT_EXCLUDED_CALL_APPS = [
  "discord",
  "vesktop",
  "webcord",
  "armcord",
  "legcord",
  "equibop",
  "dorion",
  "teamspeak",
  "ts3client",
  "mumble",
  "ventrilo",
] as const;

export interface PortLink {
  inputPortId: number;
  outputPortId: number;
}

export interface LinkDiff {
  toCreate: PortLink[];
  toRemove: number[];
}

export function isOwnVirtualNode(node: AudioNode): boolean {
  if (node.name === VIRTUAL_SOURCE_NAME || node.name === VIRTUAL_CAPTURE_NAME) {
    return true;
  }

  return (
    node.group.startsWith("pw-loopback-") &&
    (node.description === VIRTUAL_SOURCE_NAME ||
      node.description === VIRTUAL_CAPTURE_DESCRIPTION)
  );
}

export function isExcludedCallApp(
  node: AudioNode,
  excludedApps: readonly string[] = DEFAULT_EXCLUDED_CALL_APPS
): boolean {
  const terms = excludedApps
    .values()
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term !== "")
    .toArray();

  const candidates = [
    node.applicationName,
    node.processBinary,
    node.portalAppId,
    node.name,
    node.mediaName,
  ]
    .values()
    .map((value) => value.toLowerCase())
    .filter((value) => value !== "")
    .toArray();

  return candidates.some((value) => terms.some((term) => value.includes(term)));
}

export function isEligiblePlaybackStream(
  node: AudioNode,
  excludedApps: readonly string[] = DEFAULT_EXCLUDED_CALL_APPS
): boolean {
  if (node.mediaClass !== "Stream/Output/Audio" || node.virtual) {
    return false;
  }

  return !isOwnVirtualNode(node) && !isExcludedCallApp(node, excludedApps);
}

export function findCaptureNode(graph: PipeWireGraph): AudioNode | undefined {
  return graph.nodes.find(
    (node) =>
      node.name === VIRTUAL_CAPTURE_NAME &&
      node.mediaClass === "Stream/Input/Audio"
  );
}

export function findLeftoverNodes(graph: PipeWireGraph): AudioNode[] {
  return graph.nodes.filter(isOwnVirtualNode);
}

function isMonoOutput(outputPorts: readonly AudioPort[]): boolean {
  if (outputPorts.length !== 1) {
    return false;
  }

  const [first] = outputPorts;
  const channel = first?.channel ?? "";

  return channel === "" || channel === "MONO";
}

function pairByChannel(
  outputPorts: readonly AudioPort[],
  inputPorts: readonly AudioPort[]
): PortLink[] {
  const pairs: PortLink[] = [];

  for (const output of outputPorts) {
    if (output.channel === "") {
      continue;
    }

    const input = inputPorts.find((entry) => entry.channel === output.channel);

    if (input !== undefined) {
      pairs.push({ inputPortId: input.id, outputPortId: output.id });
    }
  }

  return pairs;
}

function pairByIndex(
  outputPorts: readonly AudioPort[],
  inputPorts: readonly AudioPort[]
): PortLink[] {
  const count = Math.min(outputPorts.length, inputPorts.length);
  const pairs: PortLink[] = [];

  for (let index = 0; index < count; index += 1) {
    const output = outputPorts[index];
    const input = inputPorts[index];

    if (output !== undefined && input !== undefined) {
      pairs.push({ inputPortId: input.id, outputPortId: output.id });
    }
  }

  return pairs;
}

export function matchNodePorts(
  outputPorts: readonly AudioPort[],
  inputPorts: readonly AudioPort[]
): PortLink[] {
  if (outputPorts.length === 0 || inputPorts.length === 0) {
    return [];
  }

  if (isMonoOutput(outputPorts)) {
    const [output] = outputPorts;

    return output === undefined
      ? []
      : inputPorts.map((input) => ({
          inputPortId: input.id,
          outputPortId: output.id,
        }));
  }

  const byChannel = pairByChannel(outputPorts, inputPorts);

  return byChannel.length > 0
    ? byChannel
    : pairByIndex(outputPorts, inputPorts);
}

/** Computes every port link needed from eligible desktop playback streams into our virtual capture node. */
export function desiredLinks(
  graph: PipeWireGraph,
  captureNodeId: number,
  excludedApps: readonly string[] = DEFAULT_EXCLUDED_CALL_APPS
): PortLink[] {
  const inputPorts = graph.ports.filter(
    (port) => port.nodeId === captureNodeId && port.direction === "input"
  );

  if (inputPorts.length === 0) {
    return [];
  }

  const links: PortLink[] = [];

  for (const node of graph.nodes) {
    if (!isEligiblePlaybackStream(node, excludedApps)) {
      continue;
    }

    const outputPorts = graph.ports.filter(
      (port) => port.nodeId === node.id && port.direction === "output"
    );

    links.push(...matchNodePorts(outputPorts, inputPorts));
  }

  return links;
}

function linkKey(link: PortLink): string {
  return `${link.outputPortId}->${link.inputPortId}`;
}

/** Diffs only links targeting `captureNodeId`, leaving the user's own playback links untouched. */
export function diffLinks(
  existing: readonly AudioLink[],
  desired: readonly PortLink[],
  captureNodeId: number
): LinkDiff {
  const managed = existing.filter((link) => link.inputNodeId === captureNodeId);
  const desiredKeys = new Set(desired.map(linkKey));
  const managedKeys = new Set(managed.map(linkKey));

  return {
    toCreate: desired.filter((pair) => !managedKeys.has(linkKey(pair))),
    toRemove: managed
      .values()
      .filter((link) => !desiredKeys.has(linkKey(link)))
      .map((link) => link.id)
      .toArray(),
  };
}
