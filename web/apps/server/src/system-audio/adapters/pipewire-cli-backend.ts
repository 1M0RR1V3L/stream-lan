import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

import {
  VIRTUAL_CAPTURE_DESCRIPTION,
  VIRTUAL_CAPTURE_NAME,
  VIRTUAL_SOURCE_NAME,
} from "../domain/pipewire-graph.ts";
import type { PipeWireBackend } from "../ports.ts";

const COMMAND_TIMEOUT_MS = 3000;
const STOP_FORCE_MS = 1000;

const CAPTURE_PROPS = JSON.stringify({
  "media.class": "Stream/Input/Audio",
  "node.autoconnect": false,
  "node.description": VIRTUAL_CAPTURE_DESCRIPTION,
  "node.dont-reconnect": true,
  "node.name": VIRTUAL_CAPTURE_NAME,
  "priority.session": 0,
});

const PLAYBACK_PROPS = JSON.stringify({
  "media.class": "Audio/Source",
  "node.autoconnect": false,
  "node.description": VIRTUAL_SOURCE_NAME,
  "node.name": VIRTUAL_SOURCE_NAME,
  "priority.session": 0,
});

async function readStdout(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf-8");
}

async function runCli(command: string, args: string[]): Promise<string> {
  const child = spawn(command, args, {
    signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
    stdio: ["ignore", "pipe", "ignore"],
  });

  const [, stdout] = await Promise.all([
    once(child, "close"),
    readStdout(child.stdout),
  ]);

  if (child.exitCode !== 0) {
    throw new Error(`${command} exited with code ${String(child.exitCode)}`);
  }

  return stdout;
}

export function parsePulseModuleIds(output: string): number[] {
  const ids: number[] = [];

  for (const line of output.split("\n")) {
    if (!line.includes(VIRTUAL_SOURCE_NAME)) {
      continue;
    }

    const [first] = line.trim().split(/\s+/u);
    const id = first === undefined ? Number.NaN : Math.trunc(Number(first));

    if (Number.isInteger(id)) {
      ids.push(id);
    }
  }

  return ids;
}

async function stopChildProcess(child: ReturnType<typeof spawn>) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  child.kill("SIGTERM");

  const controller = new AbortController();

  try {
    const exited = await Promise.race([
      once(child, "exit").then(() => true),
      delay(STOP_FORCE_MS, false, {
        ref: false,
        signal: controller.signal,
      }).catch(() => false),
    ]);

    if (!exited && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit").catch(() => {
        // Child already terminated.
      });
    }
  } finally {
    controller.abort();
  }
}

async function dumpGraph(): Promise<string> {
  return await runCli("pw-dump", []);
}

async function unloadPulseModule(id: number) {
  try {
    await runCli("pactl", ["unload-module", String(id)]);
  } catch {
    // Module may already be unloaded.
  }
}

/** Linux PipeWire backend built on `pw-loopback`, `pw-dump`, `pw-link`, `pw-cli`, and `pactl`. */
export function createPipeWireCliBackend(): PipeWireBackend {
  return {
    cleanupPulseModules: async () => {
      try {
        const modules = await runCli("pactl", ["list", "short", "modules"]);

        await Promise.all(parsePulseModuleIds(modules).map(unloadPulseModule));
      } catch {
        // pactl is optional when pipewire-pulse is not installed.
      }
    },
    createLink: async (outputPortId, inputPortId) => {
      await runCli("pw-link", [String(outputPortId), String(inputPortId)]);
    },
    destroyObject: async (objectId) => {
      await runCli("pw-cli", ["destroy", String(objectId)]);
    },
    dump: dumpGraph,
    isAvailable: async () => {
      try {
        await runCli("pw-loopback", ["--version"]);
        await runCli("pw-link", ["--version"]);
        await dumpGraph();

        return true;
      } catch {
        return false;
      }
    },
    removeLink: async (linkId) => {
      await runCli("pw-link", ["-d", String(linkId)]);
    },
    spawnLoopback: async () => {
      const child = spawn(
        "pw-loopback",
        ["-n", VIRTUAL_SOURCE_NAME, "-i", CAPTURE_PROPS, "-o", PLAYBACK_PROPS],
        { stdio: "ignore" }
      );

      await once(child, "spawn");

      return {
        isAlive: () => child.exitCode === null && child.signalCode === null,
        stop: async () => {
          await stopChildProcess(child);
        },
      };
    },
  };
}
