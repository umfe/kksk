const https = require("node:https");
const net = require("node:net");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");

// Replace only transport in child-process tests; CLI parsing and selection stay real.
net.createConnection = () => {
  const socket = new EventEmitter();
  socket.destroy = () => {};
  process.nextTick(() => socket.emit("connect"));
  return socket;
};

let downloads = 0;
https.request = (options, onResponse) => {
  if (
    !net.isIPv4(options.hostname) ||
    options.servername !== "speed.cloudflare.com" ||
    options.headers.Host !== "speed.cloudflare.com" ||
    options.rejectUnauthorized !== true
  ) {
    throw new Error("Unexpected download IP, Host or TLS options.");
  }

  const request = new EventEmitter();
  let response;
  let destroyed = false;
  request.destroy = () => {
    destroyed = true;
    response?.destroy();
  };
  request.end = () => {
    process.nextTick(() => {
      if (destroyed) return;
      downloads++;
      const mode = process.env.CFST_TEST_MODE;
      const success = mode === "full" || (mode === "partial" && downloads === 1);
      response = success ? Readable.from([Buffer.alloc(1024 * 1024)]) : Readable.from([]);
      response.statusCode = success ? 200 : 503;
      response.complete = true;
      onResponse(response);
    });
  };
  return request;
};
