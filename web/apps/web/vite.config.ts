import { networkInterfaces } from "node:os";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

import { listHostAddresses } from "./src/lib/host-addresses";

export default defineConfig({
  // ponytail: read once when Vite starts, so a new IP needs a dev restart or a rebuild.
  // Upgrade path: the signaling server reports its addresses in `welcome`.
  define: {
    "import.meta.env.VITE_HOST_ADDRESSES": JSON.stringify(
      listHostAddresses(networkInterfaces())
    ),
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
