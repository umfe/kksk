import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { defineConfig } from "tsup";

const publicEntries = Object.fromEntries(
  readdirSync("src/public", { withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith(".ts") && !file.name.endsWith(".d.ts"))
    .map(({ name }) => [`public/${basename(name, ".ts")}`, `src/public/${name}`]),
);

export default defineConfig({
  entry: { cli: "src/cli.ts", ...publicEntries },
  dts: { entry: publicEntries },
  format: ["cjs"],
  platform: "node",
  target: "node20",
  outDir: "dist",
  clean: true,
});
