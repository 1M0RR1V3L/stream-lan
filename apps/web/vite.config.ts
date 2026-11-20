import { networkInterfaces } from "node:os";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

// ponytail: read once when Vite starts, so a new ZeroTier IP needs a dev restart or a
// rebuild. Upgrade path: the signaling server reports its addresses in `welcome`.
function zeroTierAddress(): string {
  return (
    Object.entries(networkInterfaces())
      .filter(([name]) => /^zt|^feth|zerotier/iu.test(name))
      .flatMap(([, addresses]) => addresses ?? [])
      .find((address) => address.family === "IPv4")?.address ?? ""
  );
}

export default defineConfig({
  define: {
    "import.meta.env.VITE_ZEROTIER_HOST": JSON.stringify(zeroTierAddress()),
  },
  plugins: [
    // Must run before the React plugin: it writes routeTree.gen.ts that React compiles.
    tanstackRouter({ autoCodeSplitting: true, target: "react" }),
    react(),
    tailwindcss(),
  ],
  resolve: { tsconfigPaths: true },
  // In production Caddy routes /ws; in dev Vite stands in for it. Every interface, so
  // friends on the LAN or ZeroTier can open the dev server too.
  server: {
    host: true,
    proxy: { "/ws": { target: "ws://127.0.0.1:3001", ws: true } },
  },
});
