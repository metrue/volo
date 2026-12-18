---
description: Listen in this chat for messages posted to localhost
---

Start the inbox for this chat so a curl shows up here as the next user message.

1. Run `node cli/cursor-listen/listen.mjs` in the background. Notify on output matching `^CURSOR_INBOX `. Do not start a second listener if one is already running in this chat.
2. Each run binds its own port. The first stdout line is `listening http://127.0.0.1:<port>/messages`. Repeat that exact URL in the reply. Do not reuse another chat's port. Show this curl, reading the token from the file:

```bash
curl -sS \
  -H "Authorization: Bearer $(cat ~/.volo/cursor-listen/token)" \
  -H "Content-Type: application/json" \
  -d '{"message":"who are you"}' \
  http://127.0.0.1:<port>/messages
```

3. When a later notification contains a line starting with `CURSOR_INBOX`, do not answer and do not quote it. End that turn with no commentary. The stop hook then submits the posted text as the next user message. Answer that message the way you answer something the user typed. Leave the listener running.
