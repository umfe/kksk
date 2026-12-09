import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  CLOUDFLARE_IPV4_RANGES,
  DEFAULT_CFST_OPTIONS,
  TCP_ATTEMPTS,
  formatCfstResults,
  generateCandidates,
  getCfstExitCode,
  resolveCfstOptions,
  runCfst,
} = require("kksk/cfst");

function download(speedMBps) {
  return { speedMBps, bytesReceived: speedMBps * 1024 * 1024, durationMs: 1000 };
}

function probesFor(measurements, speeds = {}) {
  return {
    tcp: async (ip) => measurements[ip],
    download: async (ip) => download(speeds[ip] ?? 6),
  };
}

test("CFST defaults match the agreed thresholds and concurrency", () => {
  assert.deepEqual(resolveCfstOptions(), {
    minDelay: 0,
    maxDelay: 9999,
    maxLoss: 0.99,
    minSpeed: 5,
    count: 1,
    concurrency: 200,
    downloadConcurrency: 1,
  });
  assert.deepEqual(DEFAULT_CFST_OPTIONS, resolveCfstOptions());
  assert.equal(TCP_ATTEMPTS, 4);
});

test("candidate generation samples exactly one address per Cloudflare /24", () => {
  const candidates = generateCandidates();
  assert.equal(candidates.length, 5956);
  assert.equal(new Set(candidates).size, candidates.length);
  const subnets = new Set();

  for (const ip of candidates) {
    const octets = ip.split(".").map(Number);
    assert.ok(octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255));
    const subnet = octets.slice(0, 3).join(".");
    assert.ok(!subnets.has(subnet));
    subnets.add(subnet);
  }

  for (const range of CLOUDFLARE_IPV4_RANGES) {
    const [network, prefix] = range.split("/");
    const [first, second, third] = network.split(".").map(Number);
    const start = first * 65536 + second * 256 + third;
    for (let offset = 0; offset < 2 ** (24 - Number(prefix)); offset++) {
      const subnet = start + offset;
      assert.ok(subnets.has(`${Math.floor(subnet / 65536)}.${Math.floor(subnet / 256) % 256}.${subnet % 256}`));
    }
  }
});

test("invalid thresholds and counts are rejected before probing", async () => {
  for (const options of [
    { minDelay: -1 },
    { maxDelay: Infinity },
    { minDelay: 10, maxDelay: 9 },
    { maxLoss: -0.01 },
    { maxLoss: 1.01 },
    { minSpeed: NaN },
    { minSpeed: -1 },
    { count: 0 },
    { concurrency: 0 },
    { downloadConcurrency: 1.5 },
  ]) {
    assert.throws(() => resolveCfstOptions(options));
  }

  let probed = false;
  await assert.rejects(runCfst(["not-an-ip"], {}, {
    tcp: async () => { probed = true; },
    download: async () => { probed = true; },
  }), /IPv4/);
  assert.equal(probed, false);
});

test("four failures are discarded while a single success can pass default loss", async () => {
  const measured = [];
  const result = await runCfst(["10.0.0.1", "10.0.0.2"], {}, {
    tcp: async (ip) => ({ received: ip.endsWith("1") ? 0 : 1, averageDelayMs: 20 }),
    download: async (ip) => { measured.push(ip); return download(6); },
  });
  assert.deepEqual(measured, ["10.0.0.2"]);
  assert.deepEqual(result.ips, ["10.0.0.2"]);
  assert.equal(result.results[0].received, 1);
  assert.equal(result.results[0].successRate, 0.25);
  assert.equal(result.results[0].lossRate, 0.75);
});

test("latency and loss are filtered independently with inclusive boundaries", async () => {
  const measurements = {
    "10.0.0.1": { received: 4, averageDelayMs: 250 },
    "10.0.0.2": { received: 3, averageDelayMs: 50 },
    "10.0.0.3": { received: 2, averageDelayMs: 60 },
    "10.0.0.4": { received: 4, averageDelayMs: 49 },
    "10.0.0.5": { received: 4, averageDelayMs: 200 },
  };
  const result = await runCfst(Object.keys(measurements), {
    minDelay: 50, maxDelay: 200, maxLoss: 0.25, count: 10,
  }, probesFor(measurements));
  assert.deepEqual(result.ips, ["10.0.0.5", "10.0.0.2"]);

  const zeroLoss = await runCfst(Object.keys(measurements), { maxLoss: 0, count: 10 }, probesFor(measurements));
  assert.ok(zeroLoss.results.every((entry) => entry.received === 4));
});

test("downloads follow TCP rank and final sorting prioritizes success then latency then speed", async () => {
  const measurements = {
    "10.0.0.1": { received: 4, averageDelayMs: 100 },
    "10.0.0.2": { received: 3, averageDelayMs: 1 },
    "10.0.0.3": { received: 4, averageDelayMs: 10 },
    "10.0.0.4": { received: 4, averageDelayMs: 10 },
  };
  const speeds = { "10.0.0.1": 20, "10.0.0.2": 50, "10.0.0.3": 5, "10.0.0.4": 7 };
  const downloaded = [];
  const result = await runCfst(Object.keys(measurements), { count: 10 }, {
    tcp: async (ip) => measurements[ip],
    download: async (ip) => { downloaded.push(ip); return download(speeds[ip]); },
  });
  assert.deepEqual(downloaded, ["10.0.0.3", "10.0.0.4", "10.0.0.1", "10.0.0.2"]);
  assert.deepEqual(result.ips, ["10.0.0.4", "10.0.0.3", "10.0.0.1", "10.0.0.2"]);
});

test("failed and slow downloads are skipped and an exact threshold is accepted", async () => {
  const candidates = ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4"];
  const downloaded = [];
  const result = await runCfst(candidates, {}, {
    tcp: async () => ({ received: 4, averageDelayMs: 10 }),
    download: async (ip) => {
      downloaded.push(ip);
      if (ip.endsWith("1")) return null;
      return download(ip.endsWith("2") ? 4.99 : 5);
    },
  });
  assert.deepEqual(downloaded, candidates.slice(0, 3));
  assert.deepEqual(result.ips, ["10.0.0.3"]);
});

test("empty or failed downloads cannot pass even with a zero speed threshold", async () => {
  const result = await runCfst(["10.0.0.1", "10.0.0.2"], { minSpeed: 0 }, {
    tcp: async () => ({ received: 4, averageDelayMs: 10 }),
    download: async (ip) => ip.endsWith("1") ? null : download(0),
  });
  assert.deepEqual(result, { ips: [], results: [] });
  assert.equal(getCfstExitCode(result), 1);
});

test("exhausting candidates with partial results still succeeds and deduplicates IPs", async () => {
  const result = await runCfst(["10.0.0.1", "10.0.0.1"], { count: 3 }, {
    tcp: async () => ({ received: 4, averageDelayMs: 10 }),
    download: async () => download(6),
  });
  assert.deepEqual(result.ips, ["10.0.0.1"]);
  assert.equal(getCfstExitCode(result), 0);
  const empty = await runCfst([], {});
  assert.deepEqual(empty, { ips: [], results: [] });
  assert.equal(getCfstExitCode(empty), 1);
});

test("TCP and download concurrency limits are respected", async () => {
  let activeTcp = 0;
  let activeDownloads = 0;
  let maxTcp = 0;
  let maxDownloads = 0;
  const candidates = Array.from({ length: 8 }, (_, i) => `10.0.0.${i + 1}`);

  const result = await runCfst(candidates, {
    concurrency: 3, downloadConcurrency: 2, count: 20,
  }, {
    tcp: async () => {
      activeTcp++;
      maxTcp = Math.max(maxTcp, activeTcp);
      await delay(10);
      activeTcp--;
      return { received: 4, averageDelayMs: 10 };
    },
    download: async () => {
      activeDownloads++;
      maxDownloads = Math.max(maxDownloads, activeDownloads);
      await delay(10);
      activeDownloads--;
      return download(6);
    },
  });
  assert.equal(maxTcp, 3);
  assert.equal(maxDownloads, 2);
  assert.equal(activeTcp, 0);
  assert.equal(activeDownloads, 0);
  assert.equal(result.ips.length, 8);
});

test("reaching the requested count cancels and awaits in-flight downloads", async () => {
  const candidates = ["10.0.0.1", "10.0.0.2", "10.0.0.3"];
  const started = [];
  let cancelled = false;
  const result = await runCfst(candidates, { downloadConcurrency: 2 }, {
    tcp: async () => ({ received: 4, averageDelayMs: 10 }),
    download: async (ip, signal) => {
      started.push(ip);
      if (ip.endsWith("1")) {
        await delay(10);
        return download(6);
      }
      return new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          cancelled = true;
          resolve(null);
        }, { once: true });
      });
    },
  });
  assert.deepEqual(started, candidates.slice(0, 2));
  assert.equal(cancelled, true);
  assert.deepEqual(result.ips, ["10.0.0.1"]);
});

test("external cancellation and probe errors stop all active workers", async () => {
  const controller = new AbortController();
  let started = 0;
  const pending = runCfst(["10.0.0.1", "10.0.0.2"], { signal: controller.signal }, {
    tcp: async (_ip, signal) => {
      started++;
      return new Promise((resolve) => signal.addEventListener("abort", () => {
        started--;
        resolve({ received: 0, averageDelayMs: 0 });
      }, { once: true }));
    },
    download: async () => { assert.fail("download must not start"); },
  });
  assert.equal(started, 2);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(started, 0);

  let otherStopped = false;
  await assert.rejects(runCfst(["10.0.0.1", "10.0.0.2"], {}, {
    tcp: async (ip, signal) => {
      if (ip.endsWith("1")) { await delay(5); throw new Error("probe error"); }
      return new Promise((resolve) => signal.addEventListener("abort", () => {
        otherStopped = true;
        resolve({ received: 0, averageDelayMs: 0 });
      }, { once: true }));
    },
    download: async () => null,
  }), /probe error/);
  assert.equal(otherStopped, true);
});

test("table output and IP-only output describe the same results", async () => {
  const result = await runCfst(["10.0.0.1"], {}, {
    tcp: async () => ({ received: 3, averageDelayMs: 12.34 }),
    download: async () => download(6.78),
  });
  const table = formatCfstResults(result);
  assert.match(table, /IP\s+Sent\s+Received\s+Success\s+Loss\s+Avg\(ms\)\s+Speed\(MB\/s\)/);
  assert.match(table, /10\.0\.0\.1\s+4\s+3\s+75%\s+25%\s+12\.34\s+6\.78/);
  assert.equal(formatCfstResults(result, true), "10.0.0.1\n");
  assert.equal(formatCfstResults({ ips: [], results: [] }), "");
});

test("the published API includes generated TypeScript declarations", () => {
  const metadata = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const declarations = readFileSync(new URL(`../${metadata.exports["./cfst"].types}`, import.meta.url), "utf8");
  assert.match(declarations, /findCloudflareIps/);
  assert.match(declarations, /CfstRunResult/);
  assert.match(declarations, /ips: string\[\]/);
});
