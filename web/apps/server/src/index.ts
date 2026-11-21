import { buildApp } from "./app.ts";
import { parseEnv } from "./env.ts";

const env = parseEnv(process.env);
const app = await buildApp({ logger: true, maxViewers: env.MAX_VIEWERS });

await app.listen({ host: env.HOST, port: env.PORT });
