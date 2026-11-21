import { setTimeout as delay } from "node:timers/promises";

import {
  DEFAULT_EXCLUDED_CALL_APPS,
  desiredLinks,
  diffLinks,
  findCaptureNode,
  findLeftoverNodes,
  parsePipeWireDump,
} from "../domain/pipewire-graph.ts";
import type {
  LoopbackHandle,
  PipeWireBackend,
  SystemAudioCapture,
} from "../ports.ts";

const DEFAULT_SYNC_INTERVAL_MS = 1000;
const DEFAULT_STARTUP_POLL_MS = 100;
const STARTUP_POLL_ATTEMPTS = 5;

export interface SystemAudioOptions {
  excludedApps?: readonly string[];
  startupPollMs?: number;
  syncIntervalMs?: number;
}

function uniqueObjectIds(
  nodes: ReturnType<typeof findLeftoverNodes>
): number[] {
  const ids = new Set<number>();

  for (const node of nodes) {
    ids.add(node.clientId ?? node.id);
  }

  return [...ids];
}

/** Manages the virtual PipeWire capture source and keeps desktop playback links synced. */
export class SystemAudioService implements SystemAudioCapture {
  readonly #backend: PipeWireBackend;
  readonly #excludedApps: readonly string[];
  readonly #syncIntervalMs: number;
  readonly #startupPollMs: number;
  #loopback: LoopbackHandle | undefined;
  #syncTimer: ReturnType<typeof setInterval> | undefined;
  #inFlight: Promise<void> | undefined;
  #startPromise: Promise<void> | undefined;
  #stopped = false;

  constructor(backend: PipeWireBackend, options: SystemAudioOptions = {}) {
    this.#backend = backend;
    this.#excludedApps = options.excludedApps ?? DEFAULT_EXCLUDED_CALL_APPS;
    this.#syncIntervalMs = options.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS;
    this.#startupPollMs = options.startupPollMs ?? DEFAULT_STARTUP_POLL_MS;
  }

  async start() {
    if (this.#loopback !== undefined) {
      return;
    }

    if (this.#startPromise !== undefined) {
      await this.#startPromise;

      return;
    }

    this.#stopped = false;
    this.#startPromise = this.#startInternal();

    try {
      await this.#startPromise;
    } finally {
      this.#startPromise = undefined;
    }
  }

  async sync() {
    if (this.#stopped || this.#loopback === undefined) {
      return;
    }

    if (this.#inFlight !== undefined) {
      await this.#inFlight;

      return;
    }

    this.#inFlight = this.#performSync();

    try {
      await this.#inFlight;
    } finally {
      this.#inFlight = undefined;
    }
  }

  async stop() {
    this.#stopped = true;
    clearInterval(this.#syncTimer);
    this.#syncTimer = undefined;

    await this.#startPromise?.catch(() => {
      // Startup failure does not prevent shutdown cleanup.
    });
    await this.#inFlight?.catch(() => {
      // Ignore sync errors during shutdown.
    });

    if (this.#loopback !== undefined) {
      await this.#loopback.stop();
      this.#loopback = undefined;
    }

    await this.#cleanupLeftovers();
  }

  async #startInternal() {
    if (!(await this.#backend.isAvailable()) || this.#stopped) {
      return;
    }

    await this.#cleanupLeftovers();

    if (this.#stopped) {
      return;
    }

    const loopback = await this.#backend.spawnLoopback();

    if (this.#stopped) {
      await loopback.stop();

      return;
    }

    this.#loopback = loopback;
    await this.#waitAndSync(STARTUP_POLL_ATTEMPTS);

    if (!this.#stopped) {
      this.#syncTimer = setInterval(() => {
        this.sync().catch(() => {
          // A transient pw-dump/pw-link failure retries on the next tick.
        });
      }, this.#syncIntervalMs);
      this.#syncTimer.unref();
    }
  }

  async #waitAndSync(remaining: number): Promise<void> {
    if (this.#stopped || remaining <= 0) {
      return;
    }

    if ((await this.#tryInitialSync()) || this.#stopped) {
      return;
    }

    await delay(this.#startupPollMs);
    await this.#waitAndSync(remaining - 1);
  }

  async #tryInitialSync(): Promise<boolean> {
    const graph = parsePipeWireDump(await this.#backend.dump());

    if (findCaptureNode(graph) === undefined) {
      return false;
    }

    await this.#applyGraph(graph);

    return true;
  }

  async #performSync() {
    const graph = parsePipeWireDump(await this.#backend.dump());

    if (this.#stopped) {
      return;
    }

    await this.#applyGraph(graph);
  }

  async #applyGraph(graph: ReturnType<typeof parsePipeWireDump>) {
    const captureNode = findCaptureNode(graph);

    if (captureNode === undefined) {
      return;
    }

    const desired = desiredLinks(graph, captureNode.id, this.#excludedApps);
    const diff = diffLinks(graph.links, desired, captureNode.id);

    await Promise.all(
      diff.toRemove.map(async (linkId) => {
        try {
          await this.#backend.removeLink(linkId);
        } catch {
          // Link may already have vanished with its stream.
        }
      })
    );

    if (this.#stopped) {
      return;
    }

    await Promise.all(
      diff.toCreate.map(async (pair) => {
        try {
          await this.#backend.createLink(pair.outputPortId, pair.inputPortId);
        } catch {
          // Stream may have closed between pw-dump and pw-link.
        }
      })
    );
  }

  async #cleanupLeftovers() {
    await this.#backend.cleanupPulseModules();

    let rawDump: string;

    try {
      rawDump = await this.#backend.dump();
    } catch {
      return;
    }

    const leftovers = findLeftoverNodes(parsePipeWireDump(rawDump));

    await Promise.all(
      uniqueObjectIds(leftovers).map(async (id) => {
        try {
          await this.#backend.destroyObject(id);
        } catch {
          // Object may already be gone.
        }
      })
    );
  }
}
