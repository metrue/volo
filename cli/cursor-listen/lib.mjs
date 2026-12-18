import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function tighten() {
  process.umask(0o077);
}

export function stateDir() {
  if (process.env.VOLO_CURSOR_LISTEN_DIR) return path.resolve(process.env.VOLO_CURSOR_LISTEN_DIR);
  return path.join(os.homedir(), ".volo", "cursor-listen");
}

export function ensureState(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

export function loadOrCreateToken(dir) {
  const file = path.join(dir, "token");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing) return existing;
  } catch {
    // created below
  }
  const token = crypto.randomBytes(24).toString("hex");
  try {
    fs.writeFileSync(file, token + "\n", { mode: 0o600, flag: "wx" });
    return token;
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    return fs.readFileSync(file, "utf8").trim();
  }
}

function listenersDir(dir) {
  return path.join(dir, "listeners");
}

function listenerFile(dir, pid) {
  return path.join(listenersDir(dir), pid + ".json");
}

function queueDir(dir, pid) {
  return path.join(listenersDir(dir), String(pid), "queue");
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function writeListener(dir, record) {
  fs.mkdirSync(listenersDir(dir), { recursive: true, mode: 0o700 });
  fs.writeFileSync(listenerFile(dir, record.pid), JSON.stringify(record, null, 2) + "\n", { mode: 0o600 });
}

export function listListeners(dir) {
  const folder = listenersDir(dir);
  if (!fs.existsSync(folder)) return [];
  const records = [];
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith(".json")) continue;
    try {
      const record = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
      if (record && alive(record.pid)) records.push(record);
    } catch {
      continue;
    }
  }
  return records;
}

export function enqueueFor(dir, pid, message) {
  const folder = queueDir(dir, pid);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const id = "m_" + crypto.randomBytes(8).toString("hex");
  const record = { id, message, created_at: new Date().toISOString() };
  const dest = path.join(folder, id + ".json");
  fs.writeFileSync(dest, JSON.stringify(record, null, 2) + "\n", { mode: 0o600 });
  return record;
}

export function claimFor(dir, pid) {
  const folder = queueDir(dir, pid);
  if (!fs.existsSync(folder)) return null;
  const names = fs.readdirSync(folder).filter((name) => name.endsWith(".json")).sort();
  for (const name of names) {
    const full = path.join(folder, name);
    try {
      const record = JSON.parse(fs.readFileSync(full, "utf8"));
      fs.unlinkSync(full);
      return record;
    } catch {
      continue;
    }
  }
  return null;
}

function hasQueued(dir, pid) {
  const folder = queueDir(dir, pid);
  if (!fs.existsSync(folder)) return false;
  return fs.readdirSync(folder).some((name) => name.endsWith(".json"));
}

export function listenerFor(dir, conversationId) {
  const listeners = listListeners(dir);
  const bound = listeners.find((record) => record.conversation_id === conversationId);
  if (bound) return bound;
  const unbound = listeners.filter((record) => !record.conversation_id);
  const withMail = unbound.filter((record) => hasQueued(dir, record.pid));
  const pool = (withMail.length ? withMail : unbound).sort((a, b) =>
    String(b.created_at).localeCompare(String(a.created_at)),
  );
  if (!pool.length) return null;
  const chosen = { ...pool[0], conversation_id: conversationId };
  writeListener(dir, chosen);
  return chosen;
}

export function conversationIdFrom(payload) {
  for (const key of ["conversation_id", "conversationId", "composer_id", "composerId", "session_id"]) {
    if (typeof payload[key] === "string" && payload[key]) return payload[key];
  }
  return null;
}

export async function readStdin() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("hook payload must be an object");
  }
  return parsed;
}

export function writeHook(value) {
  process.stdout.write(JSON.stringify(value) + "\n");
}
