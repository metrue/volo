import {
  claimFor,
  conversationIdFrom,
  ensureState,
  listenerFor,
  readStdin,
  stateDir,
  tighten,
  writeHook,
} from "./lib.mjs";

async function main() {
  tighten();
  const payload = await readStdin();
  if (payload.hook_event_name && payload.hook_event_name !== "stop") {
    writeHook({});
    return;
  }
  if (payload.status === "aborted" || payload.status === "error") {
    writeHook({});
    return;
  }
  const conversationId = conversationIdFrom(payload);
  if (!conversationId) {
    writeHook({});
    return;
  }
  const dir = ensureState(stateDir());
  const listener = listenerFor(dir, conversationId);
  if (!listener) {
    writeHook({});
    return;
  }
  const record = claimFor(dir, listener.pid);
  if (!record) {
    writeHook({});
    return;
  }
  writeHook({ followup_message: record.message });
}

main().catch((err) => {
  process.stderr.write(String(err?.stack || err) + "\n");
  writeHook({});
  process.exit(0);
});
