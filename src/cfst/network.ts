import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createConnection, isIPv4 } from "node:net";
import { performance } from "node:perf_hooks";
import type { ClientRequest, IncomingMessage } from "node:http";

export const TCP_ATTEMPTS = 4;
export const TCP_PORT = 443;
export const TCP_TIMEOUT_MS = 1000;
export const DOWNLOAD_TIMEOUT_MS = 10_000;
export const DOWNLOAD_URL =
  "https://speed.cloudflare.com/__down?bytes=200000000";

export interface TcpMeasurement {
  received: number;
  averageDelayMs: number;
}

export interface DownloadMeasurement {
  bytesReceived: number;
  durationMs: number;
  speedMBps: number;
}

export interface TcpProbeOptions {
  port?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface DownloadProbeOptions {
  url?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function validateProbeOptions(ip: string, timeoutMs: number): void {
  if (!isIPv4(ip)) throw new Error("The candidate must be an IPv4 address.");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new Error("The probe timeout must be a positive, finite duration.");
  }
}

function connectOnce(
  ip: string,
  { port = TCP_PORT, timeoutMs = TCP_TIMEOUT_MS, signal }: TcpProbeOptions,
): Promise<number | null> {
  signal?.throwIfAborted();

  return new Promise((resolve) => {
    const start = performance.now();
    const socket = createConnection({ host: ip, port });
    let settled = false;

    const finish = (delay: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      socket.destroy();
      resolve(delay);
    };
    const abort = () => finish(null);
    const timer = setTimeout(abort, timeoutMs);

    socket.once("connect", () => finish(performance.now() - start));
    socket.once("error", abort);
    socket.once("close", abort);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

export async function measureTcp(
  ip: string,
  options: TcpProbeOptions = {},
): Promise<TcpMeasurement> {
  validateProbeOptions(ip, options.timeoutMs ?? TCP_TIMEOUT_MS);
  const port = options.port ?? TCP_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("The TCP port must be an integer between 1 and 65535.");
  }
  let received = 0;
  let totalDelayMs = 0;

  for (let attempt = 0; attempt < TCP_ATTEMPTS; attempt++) {
    options.signal?.throwIfAborted();
    const delay = await connectOnce(ip, options);
    if (delay !== null) {
      received++;
      totalDelayMs += delay;
    }
  }

  options.signal?.throwIfAborted();
  return {
    received,
    averageDelayMs: received === 0 ? 0 : totalDelayMs / received,
  };
}

export function measureDownload(
  ip: string,
  {
    url: urlText = DOWNLOAD_URL,
    timeoutMs = DOWNLOAD_TIMEOUT_MS,
    signal,
  }: DownloadProbeOptions = {},
): Promise<DownloadMeasurement | null> {
  signal?.throwIfAborted();
  validateProbeOptions(ip, timeoutMs);
  const url = new URL(urlText);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("The download URL must use HTTP or HTTPS.");
  }

  return new Promise((resolve) => {
    let req: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let settled = false;
    let bytesReceived = 0;
    let bodyStartedAt: number | undefined;

    const finish = (measurement: DownloadMeasurement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      response?.destroy();
      req?.destroy();
      resolve(measurement);
    };
    const sample = (): DownloadMeasurement | null => {
      if (bodyStartedAt === undefined || bytesReceived === 0) return null;
      const durationMs = Math.max(performance.now() - bodyStartedAt, 1);
      return {
        bytesReceived,
        durationMs,
        speedMBps: bytesReceived / (1024 * 1024) / (durationMs / 1000),
      };
    };
    const abort = () => finish(null);
    const timer = setTimeout(() => finish(sample()), timeoutMs);

    // Connect to the candidate IP, but retain the URL's virtual host and TLS SNI.
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    req = send(
      {
        protocol: url.protocol,
        hostname: ip,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        servername: url.hostname,
        rejectUnauthorized: true,
        agent: false,
        headers: {
          Host: url.host,
          "User-Agent": "kksk-cfst",
          "Accept-Encoding": "identity",
          Connection: "close",
        },
      },
      (incoming) => {
        response = incoming;
        incoming.once("error", abort);
        incoming.once("aborted", abort);
        incoming.once("close", () => {
          if (!incoming.complete) abort();
        });
        if (settled) {
          incoming.destroy();
          return;
        }
        if (incoming.statusCode !== 200) {
          abort();
          return;
        }

        bodyStartedAt = performance.now();
        incoming.on("data", (chunk: Buffer) => {
          bytesReceived += chunk.length;
        });
        incoming.once("end", () => finish(sample()));
      },
    );

    req.once("error", abort);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else req.end();
  });
}
