import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { createServer as createTcpServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

const require = createRequire(import.meta.url);
const { measureDownload, measureTcp } = require("kksk/cfst");

async function listen(server, t) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

test("TCP probing makes four independent connections and averages successful attempts", async (t) => {
  let connections = 0;
  const server = createTcpServer((socket) => { connections++; socket.end(); });
  const port = await listen(server, t);
  const result = await measureTcp("127.0.0.1", { port, timeoutMs: 1000 });
  assert.equal(connections, 4);
  assert.equal(result.received, 4);
  assert.ok(result.averageDelayMs > 0);
});

test("a closed TCP port produces zero successes without hanging", async () => {
  const server = createTcpServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const result = await measureTcp("127.0.0.1", { port, timeoutMs: 100 });
  assert.deepEqual(result, { received: 0, averageDelayMs: 0 });
});

test("download connects to the candidate IP and keeps the URL Host and path", async (t) => {
  let observed;
  const body = Buffer.alloc(512 * 1024);
  const server = createHttpServer((req, res) => {
    observed = { host: req.headers.host, path: req.url, encoding: req.headers["accept-encoding"] };
    res.writeHead(200, { "Content-Length": body.length });
    res.end(body);
  });
  const port = await listen(server, t);
  const result = await measureDownload("127.0.0.1", {
    url: `http://download.invalid:${port}/__down?bytes=524288`, timeoutMs: 1000,
  });
  assert.deepEqual(observed, { host: `download.invalid:${port}`, path: "/__down?bytes=524288", encoding: "identity" });
  assert.equal(result.bytesReceived, body.length);
  assert.ok(result.durationMs > 0);
  assert.equal(result.speedMBps, body.length / 1024 / 1024 / (result.durationMs / 1000));
});

test("chunked downloads without Content-Length still report their actual speed", async (t) => {
  const server = createHttpServer((_req, res) => {
    res.writeHead(200);
    res.write(Buffer.alloc(32 * 1024));
    res.end(Buffer.alloc(32 * 1024));
  });
  const port = await listen(server, t);
  const result = await measureDownload("127.0.0.1", { url: `http://download.invalid:${port}` });
  assert.equal(result.bytesReceived, 64 * 1024);
  assert.ok(result.speedMBps > 0);
});

test("non-200 and empty responses are rejected and redirects are not followed", async (t) => {
  let requests = 0;
  const server = createHttpServer((req, res) => {
    requests++;
    if (req.url === "/empty") { res.writeHead(200); res.end(); return; }
    res.writeHead(302, { Location: "/empty" });
    res.end("redirect");
  });
  const port = await listen(server, t);
  assert.equal(await measureDownload("127.0.0.1", { url: `http://download.invalid:${port}/redirect` }), null);
  assert.equal(requests, 1);
  assert.equal(await measureDownload("127.0.0.1", { url: `http://download.invalid:${port}/empty` }), null);
});

test("a truncated download is a failure even if some bytes were received", async (t) => {
  const server = createHttpServer((_req, res) => {
    res.writeHead(200, { "Content-Length": 1024 * 1024 });
    res.write(Buffer.alloc(1024));
    setTimeout(() => res.destroy(), 10);
  });
  const port = await listen(server, t);
  const result = await measureDownload("127.0.0.1", { url: `http://download.invalid:${port}`, timeoutMs: 1000 });
  assert.equal(result, null);
});

test("the download deadline closes a live stream and returns measured bytes", async (t) => {
  let closed = false;
  const server = createHttpServer((_req, res) => {
    res.writeHead(200);
    res.write(Buffer.alloc(64 * 1024));
    const timer = setInterval(() => res.write(Buffer.alloc(64 * 1024)), 10);
    res.on("close", () => { clearInterval(timer); closed = true; });
  });
  const port = await listen(server, t);
  const result = await measureDownload("127.0.0.1", { url: `http://download.invalid:${port}`, timeoutMs: 100 });
  assert.ok(result.bytesReceived > 0);
  assert.ok(result.durationMs > 0);
  await delay(10);
  assert.equal(closed, true);
});

test("a request without response bytes times out as a failure", async (t) => {
  const server = createHttpServer(() => {});
  const port = await listen(server, t);
  const result = await measureDownload("127.0.0.1", { url: `http://download.invalid:${port}`, timeoutMs: 30 });
  assert.equal(result, null);
});

test("cancelling an active download discards partial bytes and closes the connection", async (t) => {
  const controller = new AbortController();
  const server = createHttpServer((_req, res) => {
    res.writeHead(200);
    res.write(Buffer.alloc(64 * 1024));
    controller.abort();
  });
  const port = await listen(server, t);
  const result = await measureDownload("127.0.0.1", {
    url: `http://download.invalid:${port}`, signal: controller.signal,
  });
  assert.equal(result, null);
});

test("already cancelled probes never start network requests", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(measureTcp("127.0.0.1", { signal: controller.signal }), { name: "AbortError" });
  assert.throws(() => measureDownload("127.0.0.1", { signal: controller.signal }), { name: "AbortError" });
});

test("probe options reject hostnames, invalid ports and invalid timeouts", async () => {
  await assert.rejects(measureTcp("download.invalid"), /IPv4/);
  await assert.rejects(measureTcp("127.0.0.1", { port: 65536 }), /port/);
  await assert.rejects(measureTcp("127.0.0.1", { timeoutMs: 0 }), /timeout/);
  assert.throws(() => measureDownload("download.invalid"), /IPv4/);
  assert.throws(() => measureDownload("127.0.0.1", { timeoutMs: Infinity }), /timeout/);
  assert.throws(() => measureDownload("127.0.0.1", { url: "ftp://download.invalid" }), /HTTP/);
});
