# kksk

npm i -g kksk

## Cloudflare IP Test

```sh
kksk cfst
kksk cfst --count 3 --max-delay 200 --max-loss 0 --min-speed 0.005
kksk cfst --count 3 --ip-only > ips.txt
```

| Option | Default |
| --- | --- |
| `--min-delay <ms>` | `0` |
| `--max-delay <ms>` | `9999` |
| `--max-loss <rate>` | `0.99` |
| `--min-speed <MBps>` | `0.005` MiB/s (5.12 KiB/s) |
| `--count <number>` | `1` |
| `--concurrency <number>` | `200` |
| `--download-concurrency <number>` | `1` |
| `--ip-only` | off (print the results table) |

The command samples one IPv4 address per `/24` from the bundled Cloudflare
ranges (5956 candidates). Each address receives four TCP connection attempts on
port 443, with a one-second timeout per attempt. Addresses with no successful
connections are discarded. Latency is averaged over successful attempts only.
Latency and failure-rate limits are inclusive; a minimum latency of zero means
there is no lower limit.

Eligible addresses are ordered by TCP success rate, then average latency.
Downloads connect directly to each candidate IP while retaining
`speed.cloudflare.com` as the HTTP Host and TLS SNI, with certificate verification
enabled. The test URL is `https://speed.cloudflare.com/__down?bytes=200000000`.
The ten-second limit includes connecting and waiting for response headers. It is
a time limit for sampling, not a requirement to download all 200,000,000 bytes.

- If the response finishes normally before the deadline, the test uses the full
  response without waiting for the rest of the ten seconds.
- If the timer stops an active download, the test uses the body bytes received
  so far. A partial download can still meet `--min-speed`.
- If the connection fails, the response is cut short unexpectedly, or the request
  is cancelled, the test discards any bytes received. Non-200 responses and empty
  downloads never qualify, even with `--min-speed 0`.

Average speed is the received body size in MiB (`1024 * 1024` bytes per MiB)
divided by the time from receipt of HTTP 200 headers to the end of the sample
(in seconds, with a minimum duration of 1 ms). An average equal to or above
`--min-speed` passes the speed check. This comparison uses the unrounded speed;
the results table rounds it to two decimal places for display.

Testing stops once the requested number of addresses meet the speed threshold,
and active downloads are cancelled. Results are ordered by success rate
descending, latency ascending, then download speed descending. This finds
qualifying addresses, not the fastest address across the entire candidate pool.
Concurrent downloads share bandwidth and may finish in a different order.

The table includes IP, attempts, successes, success rate, failure rate, latency,
and download speed. `--ip-only` writes only one IP per line to stdout; progress
always goes to stderr. Any nonempty result exits with code `0`, even if fewer
addresses than requested were found. An empty result or an error exits with code
`1`; Ctrl+C cancels the test with code `130`. No CSV or system configuration is
written. The IPv4 ranges are bundled, not automatically updated.

Run the test on the network you intend to use. A VPN, TUN interface or transparent
proxy can intercept even direct IP connections and change the measured results.

## Node API

```js
const { findCloudflareIps } = require("kksk/cfst");

async function main() {
  const { ips, results } = await findCloudflareIps({ count: 3, minSpeed: 0.005 });
  console.log(ips);
  console.table(results);
}

main().catch(console.error);
```

`findCloudflareIps()` returns `{ ips, results }` without printing or changing
the process exit code. Options use camelCase names (`maxDelay`, `maxLoss`,
`downloadConcurrency`, etc.) and may include an `AbortSignal` as `signal` and an
`onProgress` callback. `runCfst(candidates, options)` runs the same selection
logic against a supplied IPv4 list. TypeScript declarations are included.

TypeScript imports values and types from the same path:

```ts
import { findCloudflareIps, type CfstOptions } from "kksk/cfst";

const options: Partial<CfstOptions> = { count: 3 };
const { ips } = await findCloudflareIps(options);
```

## Adding a Public Module

Add one entry file in `src/public/` per public module. For example, to expose
`src/lookup/index.ts` as `kksk/lookup`, add `src/public/lookup.ts`:

```ts
export * from "../lookup";
```

`pnpm build` uses tsup to bundle the CLI and each public entry separately.
For this example it writes `dist/public/lookup.js` and `dist/public/lookup.d.ts`;
no package or build configuration changes are needed. Keep `src/public/` flat
and put implementation files in `src/lookup/` so they do not become public
subpaths. Modules can reuse export names: use an import alias or a namespace
import to use both in one file. Restart `pnpm dev` after adding or removing an entry.

`pnpm typecheck` and tsup's declaration build use the same TypeScript 6 installation.
