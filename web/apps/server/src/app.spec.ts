import { on } from "node:events";

import type { WebSocket } from "@fastify/websocket";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { buildApp } from "./app.ts";

// Enough shape to assert on; the exact contract is covered by gateway.spec.ts.
const FrameSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.looseObject({
    hostToken: v.optional(v.string()),
    peerId: v.optional(v.string()),
    type: v.string(),
  })
);

type Frame = v.InferOutput<typeof FrameSchema>;

async function collect(socket: WebSocket, count: number): Promise<Frame[]> {
  const frames: Frame[] = [];

  for await (const [data] of on(socket, "message")) {
    frames.push(v.parse(FrameSchema, String(data)));

    if (frames.length === count) {
      break;
    }
  }

  return frames;
}

describe("/ws", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    await app?.close();
  });

  it("speaks JSON frames end to end, from hello to a created room", async () => {
    app = await buildApp({ maxViewers: 6 });
    await app.ready();
    const socket = await app.injectWS("/ws");
    const received = collect(socket, 3);

    socket.send(
      JSON.stringify({
        clientId: "cli_ana",
        profile: { color: "#ff8800", nickname: "Ana" },
        type: "hello",
      })
    );
    socket.send(
      JSON.stringify({ type: "create-room", visibility: "unlisted" })
    );

    const [welcome, created, joined] = await received;

    expect(welcome?.type).toBe("welcome");
    expect(welcome?.peerId).toMatch(/^peer_/u);
    expect(created?.type).toBe("room-created");
    expect(created?.hostToken).toMatch(/^htk_/u);
    expect(joined).toMatchObject({ role: "host", type: "room-joined" });
    socket.terminate();
  });

  it("answers binary frames with an error instead of crashing", async () => {
    app = await buildApp({ maxViewers: 6 });
    await app.ready();
    const socket = await app.injectWS("/ws");
    const received = collect(socket, 1);

    socket.send(Buffer.from([0xde, 0xad]));

    await expect(received).resolves.toMatchObject([
      { code: "invalid-message", type: "error" },
    ]);
    socket.terminate();
  });
});
