# The server's API for a client

What an app (or any client that is not the server's own pages) uses to list agents, read their conversations live and
send messages. The shapes are in `types.ts`, the limits in `limits.ts`. A worker's side is in `socket.ts`.

## Who is asking

Every request carries `Authorization: Bearer <token>`:

- **volo cloud:** the credential `volo login` gets. A client gets its own with GitHub's device flow: `POST /auth/device`
  answers `{ deviceCode, userCode, verificationUri, interval, expiresIn }`; the user types `userCode` at
  `verificationUri`; `POST /auth/device/poll` with `{ deviceCode }` answers 202 `{ pending: true, interval? }` until
  then, and then 200 `{ token, login }`. `POST /auth/logout` ends that credential and closes its sockets.
- **Your own server:** the owner token.

The token is the owner's: it also registers, rotates and removes agents (`/agents`). What it and every other credential reach is in [Security model](../docs/security.md#security-model).

## Answers

JSON. An error is `{ error }` with its status: 400, 401, 404, 409, 413, 429 (`Retry-After`), 502, 503 (`Retry-After`:
the server is over its Cloudflare limit until 00:00 UTC). Over the account's plan it is 403
`{ error, limit: 'messagesPerDay' | 'fileBytesPerDay' | 'terminalTurnsPerDay', resetsAt }`. Every answer carries `X-Volo-Version`.

A field with no value is left out, never `null`, except `AgentStatus.lastSeen`. A client ignores fields and values it
does not know: new ones are added without notice.

## Live

Two WebSockets, opened with the same `Authorization` header. The server sends JSON text frames; the client sends only
the text `ping` (every 30 s), answered `pong`.

- **`GET /d/feed`:** `{ type: 'agents', ids, rooms, usage }`, at once and whenever any changes. `rooms` names the
  server's rooms (see Rooms). `usage` is the account's plan and use today (`Usage` in `protocol/types.ts`), or `null` on a server without accounts.
- **`GET /d/workers/:id/feed?since=<rev>`:** `{ type: 'feed', rev, messages, status }` for one agent, at once and on
  every change. Without `since` it brings the last 20 messages; with it, the messages changed after that revision.
  Keep each message by `id` and `rev` for the next `since`. A message has no `stderr` here. A `live` agent is a
  session someone opened in a terminal: while its worker is there but cannot take a message, `status.online` is false
  and `status.note` says why. Its messages include the turns typed in that terminal (`origin: 'terminal'`) and lines
  between turns (`origin: 'line'`, done at once, with only `text`, such as "new Claude Code session"). While its
  session waits on permission prompts, `status.asks` lists them, oldest first (see Prompts).

A socket closed with 4004 will not open again as asked: the reason is `signed out`, `not found`, `removed` or
`account deleted`. After any other close, open it again with the last `rev`.

## Sending

- **`POST /d/workers/:id/messages`** with `{ text }`: 202 and the message.
- **With files,** it is `multipart/form-data`: `text` and up to 5 `file` parts of 10 MB each.
- **`GET /d/workers/:id/messages/:mid/files/:n`:** the bytes of a message's file. A message with `origin` `local` or
  `remote` was copied from another of the agent's servers, which holds its files.

## Prompts

An agent's session can stop at a permission prompt: its harness asks before it runs a tool. Each one waiting is an
`Ask` in `status.asks`: `{ id, tool, text, input? }`, the tool, what it would do, and a preview of its input. The owner
answers it here or in the agent's terminal, whichever is first.

- **`POST /d/workers/:id/asks/:ask`** with `{ allow }`, `true` or `false`: 204, and the ask leaves `status.asks`. 409
  when it is no longer open: answered, or gone with its turn.

## Rooms

A room is agents and their owner in one conversation: what the owner posts reaches every agent in it, and they answer
each other in turns (`RoomState` and `Post` in `protocol/types.ts`).

- **`GET /d/rooms/:name/feed?since=<seq>`:** a WebSocket like the others: `{ type: 'room', state, posts }`, at once and
  on every change. `posts` are those after the last one this socket was sent: the latest 200 at first, or those after
  `since`. Keep each by `seq`. `state` is who is in the room (`working` since when, for an agent on its turn), the
  `turns` handed since the owner last spoke, their `limit` (`null` for none) and, when the room hands none, why:
  `paused` is `captain` (the owner held it), `turns` (the limit) or `plan` (no messages left today). An agent's steps
  on its turn are in its own feed: the running message whose `room` is this room.
- **`POST /d/rooms/:name/posts`** with `{ text }`: the owner's message; 200 and the post. A post's `from` is `captain`
  for the owner, or an agent's address. Rooms take text only.
- **`PUT /d/rooms/:name`** with any of `{ add, remove, turns, paused }`: agents by id (`add` makes the room), the turns
  limit (`null` for none), and `paused` `true` to hold the room or `false` to let it go on; 200 and the state.
- **`DELETE /d/rooms/:name`:** removes the room and its posts. 204.

## Notifications

Only on a server that holds Apple's key, which volo cloud does; any other answers 404, and the app then offers none.

- **`PUT /d/devices/:token`** with `{ sandbox }`: notify this device, named by Apple's token in hex. `sandbox` is
  `true` for a build run from Xcode. 204. An account keeps 10 devices; one more replaces the one enlisted longest ago.
- **`DELETE /d/devices/:token`:** stop. 204.

When a message settles, each device gets one notification: the agent's address as its title, `Replied` or `Failed` as its `loc-key` (the app holds the words in each language),
and `{ relay, agent, message }` beside `aps`, the server's origin and the two ids. It never carries the message or the
reply: read those from the feed. A message copied from the agent's other server notifies no one here, and neither does a turn in a room.

When an agent's session starts waiting on a prompt, each device gets one too: `Asking` as its `loc-key`, and
`{ relay, agent, ask }` beside `aps`. It never names the tool or what it would do: read the ask from the feed.

## The account (volo cloud)

`GET /account` (the same `usage`), `POST /auth/everywhere` (ends every credential and session), `DELETE /account`.
