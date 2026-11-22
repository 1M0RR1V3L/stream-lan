import websocket from "@fastify/websocket";
import { HOST_GRACE_MS, MAX_MESSAGE_BYTES } from "@stream-lan/shared";
import Fastify from "fastify";

import { InMemoryRoomRepository } from "./rooms/adapters/in-memory-room-repository.ts";
import { RoomService } from "./rooms/application/room-service.ts";
import { InMemorySessionRepository } from "./sessions/adapters/in-memory-session-repository.ts";
import { SessionService } from "./sessions/application/session-service.ts";
import { SignalRelay } from "./signaling/application/signal-relay.ts";
import { createNoopSystemAudio } from "./system-audio/adapters/noop-system-audio.ts";
import { createPipeWireCliBackend } from "./system-audio/adapters/pipewire-cli-backend.ts";
import { SystemAudioService } from "./system-audio/application/system-audio-service.ts";
import type { SystemAudioCapture } from "./system-audio/ports.ts";
import { Gateway } from "./transport/ws/gateway.ts";
import { HEARTBEAT_MS, keepAlive } from "./transport/ws/heartbeat.ts";
import { SocketDirectory } from "./transport/ws/socket-directory.ts";

export interface AppOptions {
  maxViewers: number;
  hostGraceMs?: number;
  heartbeatMs?: number;
  logger?: boolean;
  systemAudio?: SystemAudioCapture;
}

function createDefaultSystemAudio(): SystemAudioCapture {
  return process.platform === "linux"
    ? new SystemAudioService(createPipeWireCliBackend())
    : createNoopSystemAudio();
}

/** Composition root: the only place that knows every adapter. */
export function createGateway(options: AppOptions): Gateway {
  const directory = new SocketDirectory();
  const roomRepository = new InMemoryRoomRepository();
  const sessionRepository = new InMemorySessionRepository();

  return new Gateway({
    directory,
    rooms: new RoomService(
      {
        notifier: directory,
        rooms: roomRepository,
        sessions: sessionRepository,
      },
      {
        hostGraceMs: options.hostGraceMs ?? HOST_GRACE_MS,
        maxViewers: options.maxViewers,
      }
    ),
    sessions: new SessionService(sessionRepository),
    signals: new SignalRelay({ notifier: directory, rooms: roomRepository }),
  });
}

export async function buildApp(options: AppOptions) {
  const app = Fastify({ logger: options.logger ?? false });
  const gateway = createGateway(options);
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  const systemAudio = options.systemAudio ?? createDefaultSystemAudio();

  app.addHook("onListen", async () => {
    await systemAudio.start();
  });

  app.addHook("onClose", async () => {
    await systemAudio.stop();
  });

  await app.register(websocket, {
    options: { maxPayload: MAX_MESSAGE_BYTES },
  });

  app.register((scope, _options, done) => {
    scope.get("/ws", { websocket: true }, (socket) => {
      const channel = gateway.open({
        close: () => {
          socket.close();
        },
        send: (message) => {
          if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(message));
          }
        },
      });

      const stopHeartbeat = keepAlive(socket, heartbeatMs);

      socket.on("message", (data: Buffer, isBinary: boolean) => {
        channel.receive(isBinary ? "" : data.toString("utf-8"));
      });
      socket.on("close", () => {
        stopHeartbeat();
        channel.close();
      });
    });
    done();
  });

  return await app;
}
