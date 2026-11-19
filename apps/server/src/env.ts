import { DEFAULT_MAX_VIEWERS, MAX_VIEWERS_LIMIT } from "@stream-lan/shared";
import * as v from "valibot";

const Port = v.pipe(
  v.optional(v.string(), "3001"),
  v.transform(Number),
  v.integer(),
  v.minValue(1),
  v.maxValue(65_535)
);

const MaxViewers = v.pipe(
  v.optional(v.string(), String(DEFAULT_MAX_VIEWERS)),
  v.transform(Number),
  v.integer(),
  v.minValue(1),
  v.maxValue(MAX_VIEWERS_LIMIT)
);

// Loopback by default: Caddy is the only thing that should reach the signaling port.
const EnvSchema = v.object({
  HOST: v.optional(v.string(), "127.0.0.1"),
  MAX_VIEWERS: MaxViewers,
  PORT: Port,
});

export type Env = v.InferOutput<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return v.parse(EnvSchema, source);
}
