import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { enqueueFor, ensureState, loadOrCreateToken, stateDir, tighten, writeListener } from "./lib.mjs";

const BODY_LIMIT = 64 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

function authorized(req, token) {
  const header = String(req.headers.authorization || "");
  const match = header.match(/^Bearer\s+(\S+)\s*$/i);
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(token);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(given, expected);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new HttpError(413, "body is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseMessage(body, contentType) {
  const type = contentType || "";
  const trimmed = body.trim();
  if (type.includes("application/json") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new HttpError(400, "json body must be an object");
      }
      if (typeof parsed.message !== "string" || !parsed.message.trim()) {
        throw new HttpError(400, "message is required");
      }
      return parsed.message;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (type.includes("application/json")) throw new HttpError(400, "invalid json");
    }
  }
  if (!trimmed) throw new HttpError(400, "message is required");
  return body;
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off("error", onError);
      reject(err);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      resolve(server.address());
    });
  });
}

async function main() {
  tighten();
  const dir = ensureState(stateDir());
  const token = loadOrCreateToken(dir);
  const servers = [];
  const handler = (req, res) => {
    handle(req, res, token).catch((err) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (!res.headersSent) send(res, status, { error: err instanceof HttpError ? err.message : "internal error" });
      else res.destroy();
    });
  };
  const v4 = http.createServer(handler);
  servers.push(v4);
  const address = await listen(v4, 0, "127.0.0.1");
  const port = address.port;
  const v6 = http.createServer(handler);
  try {
    await listen(v6, port, "::1");
    servers.push(v6);
  } catch {
    v6.close();
  }
  const endpoint = "http://127.0.0.1:" + port + "/messages";
  const recordFile = path.join(dir, "listeners", process.pid + ".json");
  writeListener(dir, {
    pid: process.pid,
    endpoint,
    conversation_id: process.env.CURSOR_CONVERSATION_ID || null,
    created_at: new Date().toISOString(),
  });
  const stop = () => {
    try {
      fs.unlinkSync(recordFile);
    } catch {
      // already gone
    }
    for (const server of servers) server.close();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.stdout.write("listening " + endpoint + "\n");

  async function handle(req, res, bearer) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      send(res, 200, { ok: true, endpoint });
      return;
    }
    if (!authorized(req, bearer)) {
      send(res, 401, { error: "unauthorized" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/messages") {
      const message = parseMessage(await readBody(req), req.headers["content-type"]);
      const record = enqueueFor(dir, process.pid, message);
      process.stdout.write("CURSOR_INBOX " + record.id + "\n");
      send(res, 200, { id: record.id, status: "accepted", endpoint });
      return;
    }
    send(res, 404, { error: "not found" });
  }
}

main().catch((err) => {
  process.stderr.write(String(err?.stack || err) + "\n");
  process.exit(1);
});
