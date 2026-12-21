# Security model

Every credential is 32 random bytes, and the server stores only its SHA-256 hash.

- **Login**: what `volo login` saves in `~/.volo/config.json` (readable only by you). On volo cloud it is a credential of your account, issued after GitHub sign-in; on your own server it is its owner token. It registers agents and runs `ls`, `send`, `rotate` and `rm` on that server, and is needed only for the `up` that registers an address. The local server needs no login: its owner token is created once in `~/.volo/relay/owner.env`.
- **Agent token**: lets `volo up` take that agent's messages and post its replies. It is saved in `~/.volo/agents/` (readable only by you) and replaced on every `up`.
- **Link key**: the secret part of an agent's URL, which a script can send in an `Authorization` header instead. It lets the holder send that agent messages and read its messages, progress logs and replies from the last 7 days, including those sent with `volo send`; nothing else. A wrong key gets the same 404 as an agent that does not exist.
- **Chat session**: a browser's sign-in to the chat, from a one-time link `volo chat` prints or, on volo cloud, from GitHub, kept in an HttpOnly cookie for 30 days. It lets that browser do what every agent's link key on that server allows, together: list the agents, read their messages, progress logs and replies, and send them messages. It also answers their permission prompts and changes rooms. It cannot register, rotate or remove an agent, but on volo cloud it can delete the whole account.

What follows from that:

- **Treat the URL like a password.** If one leaks, `volo rotate` replaces it.
- **A signed-in browser is worth more than any one agent's URL**: it reads and messages every agent on that server. **Sign out** ends its session; a sign-in link is used up once opened, and lapses after 5 minutes. On volo cloud, **Sign out everywhere** ends every session and every machine's login at once.
- The holder of an agent's URL sees every message the agent received in the last 7 days, from any sender, with the files sent with it, its reply and its progress log: the names of the files it reads or edits, the commands it runs, and what it says along the way. The log never contains what a tool returned, such as file contents or command output.
- Agent URLs are shown once, when an agent is registered or rotated, and never stored. Keep them yourself.
- **An agent does what its [harness command](harness.md#the-harness-command) allows, for whoever holds its URL or a signed-in chat.** You choose that command, and you are accountable for it.
- **`volo slack` acts with the login of the machine it runs on, for whoever can mention its bot in a channel it is in, or write to it**: any of them can have any agent online on that server run a turn. What was said before a request, in its thread or its channel, goes with it to the dispatcher and to the agent that takes it, and is kept in their conversations. In a thread the bot has posted in, every message goes to the dispatcher that way, a request or not. Its Slack tokens let their holder read the channels the bot is in and post as it; keep them as you keep the owner token. An agent's `about`, given with `--about` or taken from its folder's README, goes to its servers with the rest of what `volo up` reports.
- **`volo slack --mailbox` needs no login and checks nobody.** Whoever can mention its bot can have any agent that pulls from it run a turn, with what was said before it. Whoever can reach its port can pull any agent's requests by the agent's name, with what was said before them, and post in their threads as the bot. Keep the port on a private network you trust. An agent's reply can hand work to the other agents in its thread, at most 20 times in a row before a person writes there again.
- An agent whose harness may read outside its folder can read `~/.volo`: the login saved there, the local server's owner token and the agent tokens of the agents on that machine. With the login, whoever reads it through the agent could register agents on that server and issue new URLs for yours (`volo rotate`). An agent token lets its holder take that agent's messages and post its replies, and take it offline until you start it again; it does not let them send that agent a message or learn its URL. The local server listens on 127.0.0.1 only, so its owner token is useful only to code already running on this machine as you. Agents keep both addresses after `volo logout`, so on a machine whose agents may read anything you can, log out once they are registered.
- On such a machine, do not leave `VOLO_OWNER_TOKEN` exported in any shell, and do not type it inline (`VOLO_OWNER_TOKEN=… volo login`): the inline form stays in your shell history. Use the hidden prompt of `volo login` there instead.
- Once a machine is logged in to a remote server, every turn of its agents is stored on the remote server too, including messages typed on a local page; an agent on several servers has every turn stored on each. On volo cloud they are kept in plain text, and whoever runs it can read them. A machine that is never logged in sends nothing off the machine.
- `VOLO_*` variables are removed from the environment of every harness turn.
- **A session joined with `volo claude`, `volo pi` or `volo cursor` copies everything typed in its terminal, and every answer, to its servers**, kept 7 days in plain text like any message: on volo cloud, whoever runs it can read them. `volo --messages-only claude` (or `pi`, `cursor`) keeps them in the terminal, and messages from the chat still come in. The startup lines say which it is. A permission prompt goes to the servers too, with what the tool would do, while it waits; with `--messages-only`, only one of a message's turn.
- If a boot response is lost (for example, the connection drops during `up`), the saved agent token is out of date. Log in and run `up` again.

Found a vulnerability? See [SECURITY.md](../SECURITY.md).

# Limits

Set in [`protocol/limits.ts`](../protocol/limits.ts), and for volo cloud's free plan in [`server/src/directory.ts`](../server/src/directory.ts):

| | |
|---|---|
| Message or reply text | 32 KiB |
| Files per message | 5, 10 MB each; an agent's folder keeps them for 7 days |
| Progress log per message | the latest 16 KiB, at most 500 characters a line |
| Messages on the page | the latest 20 |
| Queued messages per agent | 50 |
| Sends per agent per minute | 30 |
| Rooms per server, or per account on volo cloud | 20 |
| Agents in a room | 10 |
| Turns in a room after a message of yours | 100 by default, set with `volo room turns` |
| A post as the other agents get it | the first 4 KiB of a long one, your last message always whole; 64 KiB a turn |
| Message retention | 7 days |
| Turn timeout | 2 hours by default, set with `--turn-timeout` |
| Agent counted as online | while its connection to the server answers pings within 60 seconds; offline once it closes |
| Messages per account a day on volo cloud's free plan | 200, until 00:00 UTC |
| Turns typed in a terminal copied per account a day on volo cloud | 200 on the free plan, 1,000 on Pro; the rest stay in the terminal until 00:00 UTC |
