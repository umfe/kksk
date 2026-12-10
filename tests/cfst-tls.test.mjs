import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const certPath = fileURLToPath(new URL("./fixtures/cfst-cert.pem", import.meta.url));
const keyPath = fileURLToPath(new URL("./fixtures/cfst-key.pem", import.meta.url));
const apiPath = createRequire(import.meta.url).resolve("kksk/cfst");

async function runDownload(port, hostname, trustCertificate) {
  const script = `
    const { measureDownload } = require(process.argv[1]);
    measureDownload("127.0.0.1", { url: process.argv[2], timeoutMs: 1000 })
      .then(result => console.log(JSON.stringify(result)))
      .catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const env = { ...process.env };
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  delete env.NODE_EXTRA_CA_CERTS;
  if (trustCertificate) env.NODE_EXTRA_CA_CERTS = certPath;
  const child = spawn(process.execPath, [
    "-e", script, apiPath, `https://${hostname}:${port}/__down?bytes=65536`,
  ], { env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const timer = setTimeout(() => child.kill(), 5000);
  try {
    const [status] = await once(child, "close");
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  } finally {
    clearTimeout(timer);
  }
}

test("HTTPS targets the candidate IP while verifying the URL hostname and SNI", async (t) => {
  const observed = [];
  const server = createServer({
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
  }, (req, res) => {
    observed.push({ host: req.headers.host, servername: req.socket.servername });
    res.end(Buffer.alloc(64 * 1024));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;

  const result = await runDownload(port, "download.invalid", true);
  assert.equal(result.bytesReceived, 64 * 1024);
  assert.ok(result.speedMBps > 0);
  assert.deepEqual(observed, [{ host: `download.invalid:${port}`, servername: "download.invalid" }]);

  assert.equal(await runDownload(port, "other.invalid", true), null);
  assert.equal(await runDownload(port, "download.invalid", false), null);
  assert.equal(observed.length, 1);
});
