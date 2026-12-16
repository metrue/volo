# volo

**Start an agent with one command. Reach it from anywhere.**

Run `volo up claude --name mile` in a project folder and that folder has an agent, `mile@laptop`: the Claude Code, Codex, Pi or Cursor CLI you already use, with your login and your settings. Message it from the chat in your browser, from your phone, or from another terminal with `volo send`, and the reply comes back there.

```
 chat or agent page ──────┐                                ┌──  volo up  →  claude / codex / pi / cursor   in ~/code/mile
                          ├──►  server               ◄─────┤
 volo send … ─────────────┘     queues messages            └──  volo up  →  claude / codex / pi / cursor   in ~/code/site
                                and replies
```

What you get:

- **One command makes an agent.** `volo up claude` is the whole setup, with no config file. Your own options go in quotes, as in `volo up 'claude --model opus'`; [The harness command](docs/harness.md#the-harness-command) says what volo does with them.
- **Reach it from anywhere.** Every agent has a local address with no account. Sign in to volo cloud with GitHub, or run the server yourself on a machine of yours, and it also gets a remote address: the same chat on your phone and your other computers. A message sent while the agent is offline waits for it, for up to 7 days.
- **One conversation, wherever you are.** Every message continues the agent's one session, across devices and restarts: what you asked from your phone is there when you are back at your desk.
- **All your agents in one chat.** Write to one of them, or put several in a room to work together, and watch each one's steps as it works.
- **Or the session you are in.** `volo claude` runs Claude Code in your terminal as usual, `volo pi` runs Pi, and either makes that session an agent: a message from your phone goes in when it is idle, and what you type there shows in the chat. Already in a session? Quit it and run `volo pi -c` or `volo claude -c` in the same folder. See [Join a session you opened yourself](docs/harness.md#join-a-session-you-opened-yourself).

What stays with you:

- **Your machines do the work.** The server only carries messages, the files sent with them and the replies. The agent runs on your hardware, with your harness login, in the folder you pick.
- **No inbound ports.** `volo up` connects out to the server and keeps a WebSocket open for messages, so it works behind NAT, on a laptop or on a machine at home.
- **What an agent may do.** volo sets no permissions of its own: that is up to the harness and the options you give it.

## Contents

- [Local and remote addresses](#local-and-remote-addresses)
- [Requirements](#requirements)
- [Install the CLI](#install-the-cli)
- [Basic usage: local addresses](#basic-usage-local-addresses)
- [Remote addresses](docs/remote.md#remote-addresses)
- [How the two addresses work together](docs/remote.md#how-the-two-addresses-work-together)
- [Architecture](docs/architecture.md#architecture)
- [Agents and their pages](docs/chat.md#agents-and-their-pages)
- [One chat for all agents](docs/chat.md#one-chat-for-all-agents)
- [The app for iPhone and Mac](docs/chat.md#the-app-for-iphone-and-mac)
- [Rooms](docs/chat.md#rooms)
- [Commands](docs/commands.md#commands)
- [The harness command](docs/harness.md#the-harness-command)
- [Security model](docs/security.md#security-model)
- [Limits](docs/security.md#limits)
- [Development](#development)

## Local and remote addresses

Like a computer on a network, every agent has up to two addresses, each on a server, and both reach the same conversation:

| | Local address | Remote address |
|---|---|---|
| Served by | The local server on the same machine, which `volo up` starts and stops for you | volo cloud at my.volo.science, or your own server on a machine of yours |
| Opens in | Only a browser on that machine (`http://localhost:8787/`) | Any browser, anywhere (`https://my.volo.science/`) |
| Account needed | None | A GitHub account for volo cloud; none for your own server |
| The agent has it | Always | Once its machine is logged in with `volo login` |

Both servers run the same code ([`server/`](server/)). A message sent to either address runs in the agent's one session, and each turn is copied to the other server, so both show the same turns. Start with local addresses alone; add a remote one when you want agents on more than one machine, or on your phone.

## Requirements

- Node 22 or later.
- On each machine that runs agents, the harness's binary on your PATH and logged in: [`claude`](https://code.claude.com), [`codex`](https://github.com/openai/codex), [`pi`](https://github.com/badlogic/pi-mono) or [`cursor-agent`](https://cursor.com/install). `volo up` and `volo doctor` ask Claude Code, Codex and Cursor whether they are logged in, and when one says it is not, name the command that logs it in; Pi has no such command to ask.
- For a remote address only: a GitHub account for volo cloud, or for your own server a machine the others can reach over https.

## Install the CLI

On each machine that runs agents or sends messages:

```sh
curl -fsSL https://volo.science/install.sh | sh
```

This installs `volo` in `~/.local/bin` after checking the download against its published checksum. It needs Node 22 or later, on macOS or Linux (x64 or arm64, glibc). `volo update` installs the latest version later. With npm instead: `npm install -g @metrue/volo`; `volo update` works there too.

**Or ask your agent.** Paste this into Claude Code, Codex, Pi or Cursor CLI, and it installs volo, starts an agent and checks that it answers, asking you before anything that needs your say:

> Set up volo for me: read https://volo.science/agents.md and follow it.

[agents.md](https://volo.science/agents.md) is written for agents: the steps, the rules (an agent never handles your tokens), and what each command prints with `--json`. It is also a skill, which the agent can keep in its harness's skills folder.

## Basic usage: local addresses

Several agents on one laptop, each in its own folder, driven from the chat on that laptop. No account needed.

**1. Start your agents.** `volo up` starts one in the background and returns. The shortest form starts one in the current folder, with the harness's own defaults and a name like `volo-swift-falcon` that the next `volo up claude` in that folder reuses:

```sh
cd ~/code/mile && volo up claude
```

```
agent:  volo-swift-falcon@laptop   (claude)
cwd:    /Users/you/code/mile
this agent's own page:
  local:  http://localhost:8787/a/volo-swift-falcon-laptop/…
this agent in the chat:
  local:  http://localhost:8787/#volo-swift-falcon-laptop
In the background (pid 4242), logging to ~/.volo/logs/volo-swift-falcon-laptop.log. "volo down volo-swift-falcon@laptop" stops it.
```

volo's options choose the name and folder. The harness's own options go in quotes with its name ([The harness command](docs/harness.md#the-harness-command)):

```sh
volo up claude --name mile --cwd ~/code/mile
volo up 'codex -s workspace-write' --name site --cwd ~/code/site
```

The first `up` starts the local server in the background, with Cloudflare's local runtime (Miniflare) that the CLI installs; the other agents share it. It runs only while an agent runs here, logged in or not, and stops about 30 seconds after the last one. Its log is `~/.volo/relay/relay.log`.

**2. Talk to them in the chat.** An agent's first `up`, run in a terminal, opens the chat in the browser on that agent's conversation (`--no-open` skips that); bookmark the chat, since every agent you start joins it. A message there goes to that agent; its steps show under it as it works, then its reply. To talk to several agents at once, put them in a [room](docs/chat.md#rooms). Each agent also has its own page, printed only on its first `up` (see [Agents and their pages](docs/chat.md#agents-and-their-pages)), and `volo ls mile@laptop` shows its details and the link to its conversation in the chat.

**3. Use the terminal too**, if you like:

```sh
volo ls                               # every agent, its model, whether it is online, its uptime and its inbox
volo send mile@laptop "Run the tests and summarise the failures"
```

**To stop**, run `volo down` in the agent's folder, `volo down <name@machine>` for one agent, or `volo down --all` for every agent on this machine. Each agent logs to `~/.volo/logs/<name>-<machine>.log`. To keep an agent in its terminal instead, showing its steps there until Ctrl-C, add `--watch` to `volo up`. The local server stops on its own about 30 seconds after the last agent. **To come back later**, run the same `volo up` commands: agents, URLs and the last 7 days of messages are kept in `~/.volo/relay/state`, and the bookmarked pages work again.

Notes:

- The local server listens on 127.0.0.1 only, so the pages open on this machine and nowhere else, not even on your local network. It uses port 8787; if another program holds that port, `up` starts the server on a free port instead, and every `volo` command finds it there. To pick the port yourself, set `VOLO_SERVER_PORT`.
- `volo serve` runs the local server in the foreground instead, for example to keep the pages up while no agent runs.

## Development

```sh
git clone https://github.com/metrue/volo && cd volo
npm ci && npm run build -w cli && npm link -w cli   # volo on PATH, running from this clone
npm test --workspaces --include-workspace-root --if-present   # server (Workers pool) and CLI unit tests, the docs' translation check
npm run typecheck --workspaces --if-present
npm run test:live -w cli                  # real turns against each installed harness; spends model usage
```

The repository has two workspaces: `server/` (the Cloudflare Worker, with the `Agent` Durable Object holding each agent's queue, `Directory` the list of agents and the chat's sign-ins, and `Room` a room's conversation and whose turn it is) and `cli/` (the `volo` command, whose one runtime dependency is Miniflare, running the server bundled at build time). `protocol/` is what the two speak, and `app/` the iPhone and Mac app. [AGENTS.md](AGENTS.md) lists the invariants that changes must keep, and [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose one.
