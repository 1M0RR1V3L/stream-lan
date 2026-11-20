import { defineConfig } from "vite-plus";

export default defineConfig({
  // Dev runs src/ directly (Node strips the types). The build is one ESM file with every
  // dependency inlined, so the image needs no node_modules.
  pack: {
    deps: { alwaysBundle: [/.*/u] },
    entry: ["src/index.ts"],
    format: ["esm"],
    platform: "node",
    sourcemap: true,
  },
});
