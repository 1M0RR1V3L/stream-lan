import type { WebSocket } from "@fastify/websocket";

// A sleeping laptop or a dropped Wi-Fi link never sends a close frame. Without pings
// the host's grace period would only start when TCP gives up, minutes later.
export const HEARTBEAT_MS = 15_000;

/** Terminates the socket after one missed pong. Returns the function that stops it. */
export function keepAlive(socket: WebSocket, intervalMs: number): () => void {
  let alive = true;

  socket.on("pong", () => {
    alive = true;
  });

  const timer = setInterval(() => {
    if (!alive) {
      socket.terminate();

      return;
    }

    alive = false;
    socket.ping();
  }, intervalMs);

  timer.unref();

  return () => {
    clearInterval(timer);
  };
}
