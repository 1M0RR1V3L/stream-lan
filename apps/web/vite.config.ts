import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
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
