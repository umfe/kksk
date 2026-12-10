import { Command, InvalidArgumentError } from "commander";
import {
  DEFAULT_CFST_OPTIONS,
  findCloudflareIps,
  formatCfstResults,
  getCfstExitCode,
} from "../cfst";
import type { CfstOptions, CfstProgress } from "../cfst";

function parseNumber(value: string): number {
  if (value.trim() === "" || !Number.isFinite(Number(value))) {
    throw new InvalidArgumentError("Expected a finite number.");
  }
  return Number(value);
}

function createProgressReporter(): (progress: CfstProgress) => void {
  let lastPhase: CfstProgress["phase"] | undefined;
  let lastPrintedAt = 0;

  return (progress) => {
    const now = Date.now();
    const reachedTarget =
      progress.phase === "download" && progress.accepted >= progress.target;
    if (
      progress.phase === lastPhase &&
      progress.completed !== progress.total &&
      !reachedTarget &&
      now - lastPrintedAt < 1000
    ) {
      return;
    }

    lastPhase = progress.phase;
    lastPrintedAt = now;
    const label = progress.phase === "tcp" ? "TCP" : "Download";
    const accepted =
      progress.phase === "tcp"
        ? `${progress.accepted} eligible`
        : `${progress.accepted}/${progress.target} accepted`;
    process.stderr.write(
      `${label}: ${progress.completed}/${progress.total}, ${accepted}\n`,
    );
  };
}

export function createCfstCommand(): Command {
  return new Command("cfst")
    .description("Find usable Cloudflare IPv4 addresses.")
    .option(
      "--min-delay <ms>",
      "minimum average TCP latency",
      parseNumber,
      DEFAULT_CFST_OPTIONS.minDelay,
    )
    .option(
      "--max-delay <ms>",
      "maximum average TCP latency",
      parseNumber,
      DEFAULT_CFST_OPTIONS.maxDelay,
    )
    .option(
      "--max-loss <rate>",
      "maximum TCP failure rate (0 to 1)",
      parseNumber,
      DEFAULT_CFST_OPTIONS.maxLoss,
    )
    .option(
      "--min-speed <MBps>",
      "minimum download speed in MB/s (1024 * 1024 bytes/s)",
      parseNumber,
      DEFAULT_CFST_OPTIONS.minSpeed,
    )
    .option(
      "--count <number>",
      "desired number of IP addresses",
      parseNumber,
      DEFAULT_CFST_OPTIONS.count,
    )
    .option(
      "--concurrency <number>",
      "concurrent TCP probes",
      parseNumber,
      DEFAULT_CFST_OPTIONS.concurrency,
    )
    .option(
      "--download-concurrency <number>",
      "concurrent download probes",
      parseNumber,
      DEFAULT_CFST_OPTIONS.downloadConcurrency,
    )
    .option("--ip-only", "write one IPv4 address per line to stdout (progress goes to stderr)")
    .action(async (options: CfstOptions & { ipOnly?: boolean }) => {
      const controller = new AbortController();
      const interrupt = () => controller.abort();
      process.once("SIGINT", interrupt);

      try {
        const result = await findCloudflareIps({
          minDelay: options.minDelay,
          maxDelay: options.maxDelay,
          maxLoss: options.maxLoss,
          minSpeed: options.minSpeed,
          count: options.count,
          concurrency: options.concurrency,
          downloadConcurrency: options.downloadConcurrency,
          signal: controller.signal,
          onProgress: createProgressReporter(),
        });
        process.stdout.write(formatCfstResults(result, options.ipOnly));
        process.exitCode = getCfstExitCode(result);
        if (result.ips.length === 0) {
          process.stderr.write("No IP addresses met the conditions.\n");
        }
      } catch (error) {
        if (!controller.signal.aborted) throw error;
        process.stderr.write("CFST cancelled.\n");
        process.exitCode = 130;
      } finally {
        process.removeListener("SIGINT", interrupt);
      }
    });
}
