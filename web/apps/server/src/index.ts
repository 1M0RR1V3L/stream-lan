import { buildApp } from "./app.ts";
import { parseEnv } from "./env.ts";

const env = parseEnv(process.env);
const app = await buildApp({ logger: true, maxViewers: env.MAX_VIEWERS });
let closing = false;

async function shutdown(exitCode: number) {
  if (closing) {
    return;
  }

  closing = true;
  await app.close();
  process.exit(exitCode);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    shutdown(0).catch(() => {
      process.exit(1);
    });
  });
}

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error);
  await shutdown(1);
}
