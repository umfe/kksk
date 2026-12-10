import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const tsup = join(project, "node_modules/tsup/dist/cli-default.js");
const tsc = join(project, "node_modules/typescript/bin/tsc");
const typeRoots = join(project, "node_modules/@types");

test("public modules resolve independent runtime and type exports in an external project", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "kksk-exports-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const producer = join(cwd, "producer");
  const fixtures = new URL("./fixtures/public-modules/", import.meta.url);
  cpSync(join(project, "src"), join(producer, "src"), { recursive: true });
  cpSync(new URL("src/", fixtures), join(producer, "src"), { recursive: true });
  for (const file of ["tsup.config.ts", "tsconfig.json", "package.json"]) {
    copyFileSync(join(project, file), join(producer, file));
  }
  symlinkSync(join(project, "node_modules"), join(producer, "node_modules"), "junction");

  function run(cwd, ...args) {
    const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 30_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  run(producer, tsup);

  // The consumer only gets the files shipped by the package, not its source or dev dependencies.
  const pkg = join(cwd, "node_modules/kksk");
  cpSync(join(producer, "dist"), join(pkg, "dist"), { recursive: true });
  copyFileSync(join(producer, "package.json"), join(pkg, "package.json"));
  copyFileSync(new URL("consumer.mts", fixtures), join(cwd, "consumer.mts"));
  run(cwd, tsc, "--ignoreConfig", "--module", "Node16", "--target", "ES2022", "--strict",
    "--verbatimModuleSyntax", "--typeRoots", typeRoots, "--types", "node", "consumer.mts");
  run(cwd, "consumer.mjs");
});
