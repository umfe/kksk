import { defineConfig } from "tsup";

export default defineConfig({
  entryPoints: { cli: "src/cli.ts" },
  format: ["cjs"],
  platform: "node",
  target: "node20",
  outDir: "dist",
  clean: true,
});
