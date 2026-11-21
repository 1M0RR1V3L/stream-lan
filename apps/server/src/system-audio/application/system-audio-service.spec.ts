import { describe, expect, it } from "vite-plus/test";

import {
  VIRTUAL_CAPTURE_NAME,
  VIRTUAL_SOURCE_NAME,
} from "../domain/pipewire-graph.ts";
import type { PipeWireBackend } from "../ports.ts";
import { SystemAudioService } from "./system-audio-service.ts";

interface FakeBackendState {
  available: boolean;
  created: [number, number][];
  destroyed: number[];
  dumpErrorsRemaining: number;
  dumpJson: string;
  loopbackAlive: boolean;
  loopbackStopped: boolean;
  pulseCleaned: number;
  removed: number[];
  spawnCount: number;
}

function createFakeBackend(overrides: Partial<FakeBackendState> = {}) {
  const state: FakeBackendState = {
    available: true,
    created: [],
    destroyed: [],
    dumpErrorsRemaining: 0,
    dumpJson: "[]",
    loopbackAlive: true,
    loopbackStopped: false,
    pulseCleaned: 0,
    removed: [],
    spawnCount: 0,
    ...overrides,
  };

  const backend: PipeWireBackend = {
    cleanupPulseModules: () => {
      state.pulseCleaned += 1;
    },
    createLink: (outputPortId, inputPortId) => {
      state.created.push([outputPortId, inputPortId]);
    },
    destroyObject: (objectId) => {
      state.destroyed.push(objectId);
    },
    dump: () => {
      if (state.dumpErrorsRemaining > 0) {
        state.dumpErrorsRemaining -= 1;
        throw new Error("pw-dump transient timeout");
      }

      return state.dumpJson;
    },
    isAvailable: () => state.available,
    removeLink: (linkId) => {
      state.removed.push(linkId);
    },
    spawnLoopback: () => {
      state.spawnCount += 1;
      state.loopbackAlive = true;

      return {
        isAlive: () => state.loopbackAlive,
        stop: () => {
          state.loopbackAlive = false;
          state.loopbackStopped = true;
        },
      };
    },
  };

  return { backend, state };
}

interface DumpItem {
  id: number;
  info: {
    direction?: string;
    "input-node-id"?: number;
    "input-port-id"?: number;
    "output-node-id"?: number;
    "output-port-id"?: number;
    props?: {
      "application.name"?: string;
      "application.process.binary"?: string;
      "audio.channel"?: string;
      "client.id"?: number;
      "media.class"?: string;
      "node.group"?: string;
      "node.id"?: number;
      "node.name"?: string;
      "node.virtual"?: boolean;
    };
  };
  type: string;
}

function sampleDump(options: { includeLeftover?: boolean } = {}): string {
  const objects: DumpItem[] = [
    {
      id: 10,
      info: {
        props: {
          "client.id": 100,
          "media.class": "Stream/Input/Audio",
          "node.group": "pw-loopback-42",
          "node.name": VIRTUAL_CAPTURE_NAME,
          "node.virtual": true,
        },
      },
      type: "PipeWire:Interface:Node",
    },
    {
      id: 11,
      info: {
        direction: "input",
        props: { "audio.channel": "FL", "node.id": 10 },
      },
      type: "PipeWire:Interface:Port",
    },
    {
      id: 20,
      info: {
        props: {
          "application.name": "Steam",
          "application.process.binary": "steam",
          "media.class": "Stream/Output/Audio",
        },
      },
      type: "PipeWire:Interface:Node",
    },
    {
      id: 21,
      info: {
        direction: "output",
        props: { "audio.channel": "FL", "node.id": 20 },
      },
      type: "PipeWire:Interface:Port",
    },
    {
      id: 30,
      info: {
        props: {
          "application.name": "Discord",
          "application.process.binary": "Discord",
          "media.class": "Stream/Output/Audio",
        },
      },
      type: "PipeWire:Interface:Node",
    },
    {
      id: 31,
      info: {
        direction: "output",
        props: { "audio.channel": "FL", "node.id": 30 },
      },
      type: "PipeWire:Interface:Port",
    },
  ];

  if (options.includeLeftover === true) {
    objects.push({
      id: 9,
      info: {
        props: {
          "client.id": 777,
          "media.class": "Audio/Source",
          "node.name": VIRTUAL_SOURCE_NAME,
        },
      },
      type: "PipeWire:Interface:Node",
    });
  }

  return JSON.stringify(objects);
}

function updatedDump(): string {
  const objects: DumpItem[] = [
    {
      id: 10,
      info: {
        props: {
          "client.id": 100,
          "media.class": "Stream/Input/Audio",
          "node.group": "pw-loopback-42",
          "node.name": VIRTUAL_CAPTURE_NAME,
          "node.virtual": true,
        },
      },
      type: "PipeWire:Interface:Node",
    },
    {
      id: 11,
      info: {
        direction: "input",
        props: { "audio.channel": "FL", "node.id": 10 },
      },
      type: "PipeWire:Interface:Port",
    },
    {
      id: 40,
      info: {
        props: {
          "application.name": "mpv",
          "application.process.binary": "mpv",
          "media.class": "Stream/Output/Audio",
        },
      },
      type: "PipeWire:Interface:Node",
    },
    {
      id: 41,
      info: {
        direction: "output",
        props: { "audio.channel": "FL", "node.id": 40 },
      },
      type: "PipeWire:Interface:Port",
    },
    {
      id: 900,
      info: {
        "input-node-id": 10,
        "input-port-id": 11,
        "output-node-id": 20,
        "output-port-id": 21,
      },
      type: "PipeWire:Interface:Link",
    },
  ];

  return JSON.stringify(objects);
}

describe(SystemAudioService, () => {
  it("acts as a no-op without touching PipeWire when tools are unavailable", async () => {
    const { backend, state } = createFakeBackend({ available: false });
    const service = new SystemAudioService(backend, { startupPollMs: 1 });

    await service.start();
    await service.sync();
    await service.stop();

    expect(state.spawnCount).toBe(0);
    expect(state.pulseCleaned).toBe(0);
    expect(state.created).toStrictEqual([]);
  });

  it("cleans leftovers safely (never destroying non-loopback clients), links streams, and tears down", async () => {
    const { backend, state } = createFakeBackend({
      dumpJson: sampleDump({ includeLeftover: true }),
    });

    const service = new SystemAudioService(backend, {
      startupPollMs: 1,
      syncIntervalMs: 60_000,
    });

    await service.start();

    expect(state.pulseCleaned).toBe(1);
    expect(state.destroyed).toStrictEqual([100, 9]);
    expect(state.spawnCount).toBe(1);
    expect(state.created).toStrictEqual([[21, 11]]);

    await service.stop();

    expect(state.loopbackStopped).toBe(true);
    expect(state.pulseCleaned).toBe(2);
  });

  it("survives transient dump errors on startup and respawns if pw-loopback dies", async () => {
    const { backend, state } = createFakeBackend({
      dumpErrorsRemaining: 2,
      dumpJson: sampleDump(),
    });

    const service = new SystemAudioService(backend, {
      startupPollMs: 1,
      syncIntervalMs: 60_000,
    });

    await service.start();
    expect(state.spawnCount).toBe(1);
    expect(state.created).toStrictEqual([[21, 11]]);

    state.loopbackAlive = false;
    state.dumpJson = updatedDump();
    await service.sync();

    expect(state.spawnCount).toBe(2);
    expect(state.removed).toStrictEqual([900]);
    expect(state.created).toStrictEqual([
      [21, 11],
      [41, 11],
    ]);

    await service.stop();
  });
});
