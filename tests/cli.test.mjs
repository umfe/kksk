import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

function runCli(args, cwd = projectRoot, testMode) {
  const nodeArgs = testMode
    ? ["--require", fileURLToPath(new URL("./fixtures/cfst-cli.cjs", import.meta.url))]
    : [];
  const result = spawnSync(process.execPath, [...nodeArgs, cliPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
    env: testMode ? { ...process.env, CFST_TEST_MODE: testMode } : process.env,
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
  assert.match(result.stdout, /cfst \[options\]\s+Find usable Cloudflare IPv4 addresses\./);
});

test("cfst help lists all agreed options without starting any probes", () => {
  const result = runCli(["cfst", "--help"]);
  assertSuccess(result);
  assert.match(result.stdout, /Usage: kksk cfst/);
  for (const option of [
    "--min-delay", "--max-delay", "--max-loss", "--min-speed", "--count",
    "--concurrency", "--download-concurrency", "--ip-only",
  ]) {
    assert.ok(result.stdout.includes(option));
  }
  assert.match(result.stdout, /0\.99/);
  assert.match(result.stdout, /\(default:\s*0\.005\)/);
  assert.match(result.stdout, /200/);
  assert.doesNotMatch(result.stdout, /--httping|--cfcolo/);
});

test("cfst invalid options fail before any network activity", () => {
  for (const args of [
    ["--min-delay", "-1"],
    ["--min-delay", "201", "--max-delay", "200"],
    ["--max-loss", "1.01"],
    ["--min-speed", "-1"],
    ["--count", "0"],
    ["--concurrency", "0"],
    ["--download-concurrency", "1.5"],
    ["--min-speed", "not-a-number"],
  ]) {
    const result = runCli(["cfst", ...args]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /TCP:|Download:/);
  }
  assertFailure(runCli(["cfst", "--httping"]), /unknown option '--httping'/);
  assertFailure(runCli(["cfst", "extra"]), /too many arguments/);
});

test("sk help does not execute the command", () => {
  const result = runCli(["sk", "--help"]);
  assertSuccess(result);
  assert.match(result.stdout, /Usage: kksk sk/);
  assert.notEqual(result.stdout, "sk\n");
});

test("cfst writes detailed results to stdout and progress only to stderr", () => {
  const result = runCli(["cfst"], projectRoot, "full");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /IP\s+Sent\s+Received\s+Success\s+Loss\s+Avg\(ms\)\s+Speed\(MB\/s\)/);
  assert.match(result.stdout, /\d+\.\d+\.\d+\.\d+\s+4\s+4\s+100%\s+0%/);
  assert.match(result.stderr, /TCP:.*5956/);
  assert.match(result.stderr, /Download:/);
  assert.doesNotMatch(result.stdout, /TCP:|Download:/);
  assert.doesNotMatch(result.stderr, /MaxListenersExceededWarning/);
});

function assertIpLines(stdout, count) {
  const lines = stdout.split("\n");
  assert.equal(lines.pop(), "", "expected a newline after the last IP");
  assert.equal(lines.length, count);
  assert.ok(lines.every(isIPv4), `expected only IPv4 addresses: ${stdout}`);
  assert.equal(new Set(lines).size, count);
}

test("cfst --ip-only writes one IPv4 per line to stdout and progress to stderr", () => {
  const result = runCli(["cfst", "--count", "3", "--ip-only"], tmpdir(), "full");
  assert.equal(result.status, 0, result.stderr);
  assertIpLines(result.stdout, 3);
  assert.match(result.stderr, /^TCP:/m);
  assert.match(result.stderr, /^Download:/m);
});

test("cfst partial results exit successfully while no results exit with code one", () => {
  const partial = runCli(["cfst", "--count", "3", "--ip-only"], projectRoot, "partial");
  assert.equal(partial.status, 0, partial.stderr);
  assertIpLines(partial.stdout, 1);

  const empty = runCli(["cfst", "--ip-only"], projectRoot, "empty");
  assert.equal(empty.status, 1);
  assert.equal(empty.stdout, "");
  assert.match(empty.stderr, /No IP addresses met the conditions/);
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
