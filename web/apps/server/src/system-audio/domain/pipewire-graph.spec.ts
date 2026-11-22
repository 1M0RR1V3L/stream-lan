import { describe, expect, it } from "vite-plus/test";

import {
  VIRTUAL_CAPTURE_NAME,
  VIRTUAL_SOURCE_NAME,
  desiredLinks,
  diffLinks,
  findCaptureNode,
  findLeftoverNodes,
  isEligiblePlaybackStream,
  matchNodePorts,
  parsePipeWireDump,
} from "./pipewire-graph.ts";
import type { AudioNode, AudioPort } from "./pipewire-graph.ts";

interface RawNodeProps {
  "application.name"?: string | number | boolean | null;
  "application.process.binary"?: string;
  "client.id"?: number;
  "media.class"?: string;
  "media.name"?: string | number | boolean | null;
  "node.description"?: string;
  "node.group"?: string;
  "node.name"?: string;
  "node.virtual"?: boolean | string;
  "pipewire.access.portal.app_id"?: string;
}

function rawNode(id: number, props: RawNodeProps) {
  return {
    id,
    info: { props },
    type: "PipeWire:Interface:Node",
  };
}

function rawPort(
  id: number,
  nodeId: number,
  port: { channel: string; direction: "input" | "output" }
) {
  return {
    id,
    info: {
      direction: port.direction,
      props: {
        "audio.channel": port.channel,
        "node.id": nodeId,
        "port.name": `${port.direction}_${port.channel}`,
      },
    },
    type: "PipeWire:Interface:Port",
  };
}

function rawLink(
  id: number,
  output: [number, number],
  input: [number, number]
) {
  return {
    id,
    info: {
      "input-node-id": input[0],
      "input-port-id": input[1],
      "output-node-id": output[0],
      "output-port-id": output[1],
    },
    type: "PipeWire:Interface:Link",
  };
}

function makeNode(overrides: Partial<AudioNode> = {}): AudioNode {
  return {
    applicationName: "Firefox",
    clientId: 100,
    description: "",
    group: "",
    id: 1,
    linkGroup: "",
    mediaClass: "Stream/Output/Audio",
    mediaName: "YouTube",
    name: "Firefox",
    portalAppId: "",
    processBinary: "firefox",
    virtual: false,
    ...overrides,
  };
}

describe(parsePipeWireDump, () => {
  it("extracts nodes, ports, and links, handling pw-dump primitive coercion and malformed JSON", () => {
    expect(parsePipeWireDump("not-json")).toStrictEqual({
      links: [],
      nodes: [],
      ports: [],
    });

    const dump = JSON.stringify([
      rawNode(10, {
        "application.name": "Zen",
        "application.process.binary": "zen",
        "client.id": 50,
        "media.class": "Stream/Output/Audio",
        "media.name": 1984,
        "node.name": "Zen",
        "node.virtual": "false",
        "pipewire.access.portal.app_id": "app.zen_browser.zen",
      }),
      rawPort(101, 10, { channel: "FL", direction: "output" }),
      rawPort(201, 20, { channel: "FL", direction: "input" }),
      rawLink(300, [10, 101], [20, 201]),
      { id: 999, type: "PipeWire:Interface:Core" },
    ]);

    const graph = parsePipeWireDump(dump);

    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({
      applicationName: "Zen",
      clientId: 50,
      id: 10,
      mediaClass: "Stream/Output/Audio",
      mediaName: "1984",
      portalAppId: "app.zen_browser.zen",
      processBinary: "zen",
      virtual: false,
    });
    expect(graph.ports).toHaveLength(2);
    expect(graph.links).toStrictEqual([
      {
        id: 300,
        inputNodeId: 20,
        inputPortId: 201,
        outputNodeId: 10,
        outputPortId: 101,
      },
    ]);
  });
});

describe(isEligiblePlaybackStream, () => {
  it("allows real desktop playback streams and keeps browser tabs named stream-lan", () => {
    expect(isEligiblePlaybackStream(makeNode())).toBe(true);
    expect(
      isEligiblePlaybackStream(
        makeNode({
          applicationName: "Zen",
          mediaName: "stream-lan",
          name: "Zen",
        })
      )
    ).toBe(true);
  });

  it("excludes voice-call apps across application name, binary, portal app id, node name, and media name", () => {
    const callApps: Partial<AudioNode>[] = [
      { applicationName: "Discord", processBinary: "Discord" },
      {
        applicationName: "WEBRTC VoiceEngine",
        mediaName: "Playback",
        processBinary: "vesktop",
      },
      {
        applicationName: "WEBRTC VoiceEngine",
        mediaName: "Playback",
        portalAppId: "com.discordapp.Discord",
        processBinary: "zypak-sandbox",
      },
      { applicationName: "Chromium", mediaName: "Discord | #voice" },
      { applicationName: "TeamSpeak 3", processBinary: "ts3client" },
      { applicationName: "Mumble", processBinary: "mumble" },
      { applicationName: "WebCord", name: "WebCord" },
      { applicationName: "ArmCord", name: "ArmCord" },
    ];

    for (const entry of callApps) {
      expect(isEligiblePlaybackStream(makeNode(entry))).toBe(false);
    }
  });

  it("excludes virtual filter-chain nodes, our own loopback nodes, and non-playback classes", () => {
    expect(
      isEligiblePlaybackStream(
        makeNode({
          applicationName: "",
          name: "hyperx_eq.output",
          processBinary: "",
          virtual: true,
        })
      )
    ).toBe(false);
    expect(
      isEligiblePlaybackStream(makeNode({ name: VIRTUAL_SOURCE_NAME }))
    ).toBe(false);
    expect(
      isEligiblePlaybackStream(makeNode({ name: VIRTUAL_CAPTURE_NAME }))
    ).toBe(false);
    expect(
      isEligiblePlaybackStream(makeNode({ mediaClass: "Audio/Sink" }))
    ).toBe(false);
  });
});

describe(matchNodePorts, () => {
  const inputs: AudioPort[] = [
    { channel: "FL", direction: "input", id: 1, name: "input_FL", nodeId: 99 },
    { channel: "FR", direction: "input", id: 2, name: "input_FR", nodeId: 99 },
  ];

  it("matches stereo channels and duplicates mono streams to both capture inputs", () => {
    const stereo: AudioPort[] = [
      { channel: "FR", direction: "output", id: 11, name: "out_FR", nodeId: 5 },
      { channel: "FL", direction: "output", id: 10, name: "out_FL", nodeId: 5 },
    ];

    const mono: AudioPort[] = [
      { channel: "MONO", direction: "output", id: 20, name: "mono", nodeId: 6 },
    ];

    expect(matchNodePorts(stereo, inputs)).toStrictEqual([
      { inputPortId: 2, outputPortId: 11 },
      { inputPortId: 1, outputPortId: 10 },
    ]);
    expect(matchNodePorts(mono, inputs)).toStrictEqual([
      { inputPortId: 1, outputPortId: 20 },
      { inputPortId: 2, outputPortId: 20 },
    ]);
  });
});

describe("desiredLinks and diffLinks", () => {
  it("routes eligible streams into stream-lan-capture while leaving existing headphone links alone", () => {
    const graph = parsePipeWireDump(
      JSON.stringify([
        rawNode(1, {
          "media.class": "Stream/Input/Audio",
          "node.name": VIRTUAL_CAPTURE_NAME,
          "node.virtual": true,
        }),
        rawPort(11, 1, { channel: "FL", direction: "input" }),
        rawPort(12, 1, { channel: "FR", direction: "input" }),
        rawNode(2, {
          "application.name": "Spotify",
          "application.process.binary": "spotify",
          "media.class": "Stream/Output/Audio",
        }),
        rawPort(21, 2, { channel: "FL", direction: "output" }),
        rawPort(22, 2, { channel: "FR", direction: "output" }),
        rawNode(3, {
          "application.name": "Discord",
          "application.process.binary": "Discord",
          "media.class": "Stream/Output/Audio",
        }),
        rawPort(31, 3, { channel: "FL", direction: "output" }),
        rawPort(32, 3, { channel: "FR", direction: "output" }),
        rawNode(4, {
          "media.class": "Audio/Sink",
          "node.name": "headphones",
        }),
        rawPort(41, 4, { channel: "FL", direction: "input" }),
        rawPort(42, 4, { channel: "FR", direction: "input" }),
        rawLink(500, [3, 31], [4, 41]),
        rawLink(501, [3, 31], [1, 11]),
        rawLink(502, [2, 21], [1, 11]),
      ])
    );

    const capture = findCaptureNode(graph);

    expect(capture?.id).toBe(1);
    expect(findLeftoverNodes(graph).map((node) => node.id)).toStrictEqual([1]);

    const desired = desiredLinks(graph, 1);

    expect(desired).toStrictEqual([
      { inputPortId: 11, outputPortId: 21 },
      { inputPortId: 12, outputPortId: 22 },
    ]);

    expect(diffLinks(graph.links, desired, 1)).toStrictEqual({
      toCreate: [{ inputPortId: 12, outputPortId: 22 }],
      toRemove: [501],
    });
  });
});
