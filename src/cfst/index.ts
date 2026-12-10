import { setMaxListeners } from "node:events";
import { isIPv4 } from "node:net";
import { generateCandidates } from "./ip";
import { measureDownload, measureTcp, TCP_ATTEMPTS } from "./network";
import type { DownloadMeasurement, TcpMeasurement } from "./network";

export { CLOUDFLARE_IPV4_RANGES, generateCandidates } from "./ip";
export {
  DOWNLOAD_TIMEOUT_MS,
  DOWNLOAD_URL,
  measureDownload,
  measureTcp,
  TCP_ATTEMPTS,
  TCP_PORT,
  TCP_TIMEOUT_MS,
} from "./network";
export type {
  DownloadMeasurement,
  DownloadProbeOptions,
  TcpMeasurement,
  TcpProbeOptions,
} from "./network";

export const DEFAULT_CFST_OPTIONS = {
  minDelay: 0,
  maxDelay: 9999,
  maxLoss: 0.99,
  minSpeed: 0.005,
  count: 1,
  concurrency: 200,
  downloadConcurrency: 1,
} as const;

export interface CfstProgress {
  phase: "tcp" | "download";
  completed: number;
  total: number;
  accepted: number;
  target: number;
}

export interface CfstOptions {
  minDelay: number;
  maxDelay: number;
  maxLoss: number;
  minSpeed: number;
  count: number;
  concurrency: number;
  downloadConcurrency: number;
  signal?: AbortSignal;
  onProgress?: (progress: CfstProgress) => void;
}

export interface CfstResult {
  ip: string;
  sent: number;
  received: number;
  successRate: number;
  lossRate: number;
  averageDelayMs: number;
  downloadSpeedMBps: number;
}

export interface CfstRunResult {
  ips: string[];
  results: CfstResult[];
}

export interface CfstProbes {
  tcp: (ip: string, signal?: AbortSignal) => Promise<TcpMeasurement>;
  download: (
    ip: string,
    signal?: AbortSignal,
  ) => Promise<DownloadMeasurement | null>;
}

const defaultProbes: CfstProbes = {
  tcp: (ip, signal) => measureTcp(ip, { signal }),
  download: (ip, signal) => measureDownload(ip, { signal }),
};

export function resolveCfstOptions(input: Partial<CfstOptions> = {}): CfstOptions {
  const options = { ...DEFAULT_CFST_OPTIONS, ...input };

  for (const key of ["minDelay", "maxDelay", "minSpeed"] as const) {
    if (!Number.isFinite(options[key]) || options[key] < 0) {
      throw new Error(`${key} must be a finite, non-negative number.`);
    }
  }
  if (options.minDelay > options.maxDelay) {
    throw new Error("minDelay must not exceed maxDelay.");
  }
  if (
    !Number.isFinite(options.maxLoss) ||
    options.maxLoss < 0 ||
    options.maxLoss > 1
  ) {
    throw new Error("maxLoss must be a number between 0 and 1.");
  }
  for (const key of ["count", "concurrency", "downloadConcurrency"] as const) {
    if (!Number.isSafeInteger(options[key]) || options[key] < 1) {
      throw new Error(`${key} must be a positive integer.`);
    }
  }

  return options;
}

export function compareResults(a: CfstResult, b: CfstResult): number {
  return (
    b.successRate - a.successRate ||
    a.averageDelayMs - b.averageDelayMs ||
    b.downloadSpeedMBps - a.downloadSpeedMBps
  );
}

export async function runCfst(
  inputCandidates: readonly string[],
  input: Partial<CfstOptions> = {},
  probes: CfstProbes = defaultProbes,
): Promise<CfstRunResult> {
  const options = resolveCfstOptions(input);
  options.signal?.throwIfAborted();
  const candidates = [...new Set(inputCandidates)];
  if (candidates.some((ip) => !isIPv4(ip))) {
    throw new Error("All candidates must be IPv4 addresses.");
  }

  const controller = new AbortController();
  setMaxListeners(
    Math.max(10, options.concurrency, options.downloadConcurrency),
    controller.signal,
  );
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();

  const eligible: CfstResult[] = [];
  const results: CfstResult[] = [];
  let tcpCursor = 0;
  let tcpCompleted = 0;
  let downloadCursor = 0;
  let downloadCompleted = 0;

  const report = (phase: CfstProgress["phase"]) => {
    options.onProgress?.({
      phase,
      completed: phase === "tcp" ? tcpCompleted : downloadCompleted,
      total: phase === "tcp" ? candidates.length : eligible.length,
      accepted: phase === "tcp" ? eligible.length : results.length,
      target: options.count,
    });
  };

  const runWorkers = async (count: number, worker: () => Promise<void>) => {
    let failed = false;
    let workerError: unknown;

    await Promise.all(
      Array.from({ length: count }, async () => {
        try {
          await worker();
        } catch (error) {
          if (!controller.signal.aborted) {
            failed = true;
            workerError = error;
            controller.abort();
          }
        }
      }),
    );

    if (failed) throw workerError;
    options.signal?.throwIfAborted();
  };

  const tcpWorker = async () => {
    while (!controller.signal.aborted && tcpCursor < candidates.length) {
      const ip = candidates[tcpCursor++];
      const measurement = await probes.tcp(ip, controller.signal);
      if (controller.signal.aborted) return;
      tcpCompleted++;
      const lossRate = (TCP_ATTEMPTS - measurement.received) / TCP_ATTEMPTS;

      if (
        measurement.received > 0 &&
        measurement.averageDelayMs >= options.minDelay &&
        measurement.averageDelayMs <= options.maxDelay &&
        lossRate <= options.maxLoss
      ) {
        eligible.push({
          ip,
          sent: TCP_ATTEMPTS,
          received: measurement.received,
          successRate: measurement.received / TCP_ATTEMPTS,
          lossRate,
          averageDelayMs: measurement.averageDelayMs,
          downloadSpeedMBps: 0,
        });
      }
      report("tcp");
    }
  };

  const downloadWorker = async () => {
    while (!controller.signal.aborted && downloadCursor < eligible.length) {
      const candidate = eligible[downloadCursor++];
      const measurement = await probes.download(candidate.ip, controller.signal);
      if (controller.signal.aborted) return;
      downloadCompleted++;

      if (
        measurement !== null &&
        measurement.bytesReceived > 0 &&
        measurement.durationMs > 0 &&
        Number.isFinite(measurement.speedMBps) &&
        measurement.speedMBps >= options.minSpeed
      ) {
        results.push({
          ...candidate,
          downloadSpeedMBps: measurement.speedMBps,
        });
      }
      report("download");
      if (results.length >= options.count) {
        controller.abort();
      }
    }
  };

  try {
    report("tcp");
    await runWorkers(Math.min(options.concurrency, candidates.length), tcpWorker);
    eligible.sort(compareResults);

    report("download");
    // Wait for cancelled probes to settle before returning early results.
    await runWorkers(
      Math.min(options.downloadConcurrency, eligible.length),
      downloadWorker,
    );

    results.sort(compareResults);
    return { ips: results.map((result) => result.ip), results };
  } finally {
    controller.abort();
    options.signal?.removeEventListener("abort", abort);
  }
}

export async function findCloudflareIps(
  options: Partial<CfstOptions> = {},
): Promise<CfstRunResult> {
  resolveCfstOptions(options);
  options.signal?.throwIfAborted();
  return runCfst(generateCandidates(), options);
}

export function getCfstExitCode(result: CfstRunResult): 0 | 1 {
  return result.ips.length > 0 ? 0 : 1;
}

export function formatCfstResults(result: CfstRunResult, ipOnly = false): string {
  if (ipOnly) return result.ips.map((ip) => `${ip}\n`).join("");
  if (result.results.length === 0) return "";

  const rows = [
    ["IP", "Sent", "Received", "Success", "Loss", "Avg(ms)", "Speed(MB/s)"],
    ...result.results.map((entry) => [
      entry.ip,
      String(entry.sent),
      String(entry.received),
      `${(entry.successRate * 100).toFixed(0)}%`,
      `${(entry.lossRate * 100).toFixed(0)}%`,
      entry.averageDelayMs.toFixed(2),
      entry.downloadSpeedMBps.toFixed(2),
    ]),
  ];
  const widths = rows[0].map((_, index) =>
    Math.max(...rows.map((row) => row[index].length)),
  );

  return `${rows
    .map((row) =>
      row
        .map((cell, index) => cell.padEnd(widths[index]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n")}\n`;
}
