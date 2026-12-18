# A message into an open Cursor chat

volo runs Cursor as `cursor-agent --print`. That is one headless turn. The process ends at `sessionEnd` and never runs the `stop` hook, so the text cannot appear inside a chat that is already open.

An open chat receives a message only from a listener that chat started.

## Listen

In the chat, run `/listen`. The command starts `cli/cursor-listen/listen.mjs`. The process binds `127.0.0.1` and `::1` on its own port and prints `listening http://127.0.0.1:<port>/messages`. A second chat gets another port.

`POST /messages` needs the bearer token in `~/.volo/cursor-listen/token`. The body is `{"message":"who are you"}` or the raw text. The process stores the text for itself and prints `CURSOR_INBOX <id>`. The message text is not on that line. The response is `{"status":"accepted"}`.

```bash
curl -sS \
  -H "Authorization: Bearer $(cat ~/.volo/cursor-listen/token)" \
  -H "Content-Type: application/json" \
  -d '{"message":"who are you"}' \
  http://127.0.0.1:<port>/messages
```

The chat watches that process. The `CURSOR_INBOX` line wakes it. The chat does not answer the wake.

## The next user message

When the turn ends, the `stop` hook returns the stored text as `followup_message`. Cursor submits that string as the next user message. The answer is an ordinary reply.

```json
{ "followup_message": "who are you" }
```

The hook is loaded when the interactive session starts. A session that started before `.cursor/hooks.json` exists does not deliver. Point the hook at `cli/cursor-listen/hooks/stop.sh`.

```json
{
  "version": 1,
  "hooks": {
    "stop": [
      {
        "command": "cli/cursor-listen/hooks/stop.sh",
        "timeout": 10,
        "loop_limit": 20
      }
    ]
  }
}
```

## What does not work

`--print` never calls `stop`. A shared port leaves a message queued for a session that has already exited, and another chat cannot take it. Quoting the wake as "a message arrived" puts the text in the assistant's reply instead of in the chat as the user's message.

The reference is `cli/cursor-listen/`.
