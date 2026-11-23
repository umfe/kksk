import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

function runCli(args, cwd = projectRoot) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.ifError(result.error);
  return result;
}

function assertSuccess(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
}

function assertFailure(result, message) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, message);
  assert.doesNotMatch(result.stderr, /Usage: kksk/);
}

test("sk prints exactly one line", () => {
  const result = runCli(["sk"]);
  assertSuccess(result);
  assert.equal(result.stdout, "sk\n");
});

test("sk works outside the project directory", () => {
  const result = runCli(["sk"], tmpdir());
  assertSuccess(result);
  assert.equal(result.stdout, "sk\n");
});

test("no arguments displays root help successfully", () => {
  const result = runCli([]);
  assertSuccess(result);
  assert.match(result.stdout, /Usage: kksk/);
  assert.match(result.stdout, /sk\s+Print sk\./);
});

test("root help lists commands and version option", () => {
  const result = runCli(["--help"]);
  assertSuccess(result);
  assert.match(result.stdout, /Usage: kksk/);
  assert.match(result.stdout, /--version/);
  assert.match(result.stdout, /sk\s+Print sk\./);
});

test("sk help does not execute the command", () => {
  const result = runCli(["sk", "--help"]);
  assertSuccess(result);
  assert.match(result.stdout, /Usage: kksk sk/);
  assert.notEqual(result.stdout, "sk\n");
});

test("help command shows subcommand help", () => {
  const result = runCli(["help", "sk"]);
  assertSuccess(result);
  assert.match(result.stdout, /Usage: kksk sk/);
});

test("version matches package metadata", () => {
  for (const option of ["--version", "-V"]) {
    const result = runCli([option]);
    assertSuccess(result);
    assert.equal(result.stdout, `${packageJson.version}\n`);
  }
});

test("unknown commands fail instead of printing sk", () => {
  assertFailure(runCli(["missing"]), /unknown command 'missing'/);
});

test("unknown root options fail", () => {
  assertFailure(runCli(["--missing"]), /unknown option '--missing'/);
});

test("unknown sk options fail", () => {
  assertFailure(runCli(["sk", "--missing"]), /unknown option '--missing'/);
});

test("extra sk arguments fail", () => {
  assertFailure(runCli(["sk", "extra"]), /too many arguments/);
});

test("npm executable points to a built file with a shebang", () => {
  assert.equal(packageJson.bin.kksk, "dist/cli.js");
  assert.match(readFileSync(cliPath, "utf8"), /^#!\/usr\/bin\/env node\r?\n/);
  assert.deepEqual(packageJson.files, ["dist"]);
});
