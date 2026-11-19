import { defineConfig } from "vite-plus";

export default defineConfig({
  // Dev runs src/ directly (Node strips the types). The build is one ESM file with the
  // workspace's own TypeScript packages inlined, so a deploy needs no workspace layout.
  pack: {
    entry: ["src/index.ts"],
    format: ["esm"],
    noExternal: [/^@stream-lan\//u],
    platform: "node",
    sourcemap: true,
  },
});
