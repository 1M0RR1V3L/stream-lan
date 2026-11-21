import { buildApp } from "./app.ts";
import { parseEnv } from "./env.ts";

const env = parseEnv(process.env);
const app = await buildApp({ logger: true, maxViewers: env.MAX_VIEWERS });

async function shutdown() {
  await app.close();
  process.exit(0);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    shutdown().catch(() => {
      process.exit(1);
    });
  });
}

await app.listen({ host: env.HOST, port: env.PORT });
