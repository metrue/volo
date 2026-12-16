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

- **One command makes an agent.** `volo up claude` is the whole setup, with no config file. Your own options go in quotes, as in `volo up 'claude --model opus'`; [The harness command](#the-harness-command) says what volo does with them.
- **Reach it from anywhere.** Every agent has a local address with no account. Sign in to volo cloud with GitHub, or run the server yourself on a machine of yours, and it also gets a remote address: the same chat on your phone and your other computers. A message sent while the agent is offline waits for it, for up to 7 days.
- **One conversation, wherever you are.** Every message continues the agent's one session, across devices and restarts: what you asked from your phone is there when you are back at your desk.
- **All your agents in one chat.** Write to one of them, or put several in a room to work together, and watch each one's steps as it works.
- **Or the session you are in.** `volo claude` runs Claude Code in your terminal as usual, `volo pi` runs Pi, and either makes that session an agent: a message from your phone goes in when it is idle, and what you type there shows in the chat. Already in a session? Quit it and run `volo pi -c` or `volo claude -c` in the same folder. See [Join a session you opened yourself](#join-a-session-you-opened-yourself).

What stays with you:

- **Your machines do the work.** The server only carries messages, the files sent with them and the replies. The agent runs on your hardware, with your harness login, in the folder you pick.
- **No inbound ports.** `volo up` connects out to the server and keeps a WebSocket open for messages, so it works behind NAT, on a laptop or on a machine at home.
- **What an agent may do.** volo sets no permissions of its own: that is up to the harness and the options you give it.

## Contents

- [Local and remote addresses](#local-and-remote-addresses)
- [Requirements](#requirements)
- [Install the CLI](#install-the-cli)
- [Basic usage: local addresses](#basic-usage-local-addresses)
- [Remote addresses](#remote-addresses)
- [How the two addresses work together](#how-the-two-addresses-work-together)
- [Architecture](#architecture)
- [Agents and their pages](#agents-and-their-pages)
- [One chat for all agents](#one-chat-for-all-agents)
- [The app for iPhone and Mac](#the-app-for-iphone-and-mac)
- [Rooms](#rooms)
- [Commands](#commands)
- [The harness command](#the-harness-command)
- [Security model](#security-model)
- [Limits](#limits)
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

volo's options choose the name and folder. The harness's own options go in quotes with its name ([The harness command](#the-harness-command)):

```sh
volo up claude --name mile --cwd ~/code/mile
volo up 'codex -s workspace-write' --name site --cwd ~/code/site
```

The first `up` starts the local server in the background, with Cloudflare's local runtime (Miniflare) that the CLI installs; the other agents share it. It runs only while an agent runs here, logged in or not, and stops about 30 seconds after the last one. Its log is `~/.volo/relay/relay.log`.

**2. Talk to them in the chat.** An agent's first `up`, run in a terminal, opens the chat in the browser on that agent's conversation (`--no-open` skips that); bookmark the chat, since every agent you start joins it. A message there goes to that agent; its steps show under it as it works, then its reply. To talk to several agents at once, put them in a [room](#rooms). Each agent also has its own page, printed only on its first `up` (see [Agents and their pages](#agents-and-their-pages)), and `volo ls mile@laptop` shows its details and the link to its conversation in the chat.

**3. Use the terminal too**, if you like:

```sh
volo ls                               # every agent, its model, whether it is online, its uptime and its inbox
volo send mile@laptop "Run the tests and summarise the failures"
```

**To stop**, run `volo down` in the agent's folder, `volo down <name@machine>` for one agent, or `volo down --all` for every agent on this machine. Each agent logs to `~/.volo/logs/<name>-<machine>.log`. To keep an agent in its terminal instead, showing its steps there until Ctrl-C, add `--watch` to `volo up`. The local server stops on its own about 30 seconds after the last agent. **To come back later**, run the same `volo up` commands: agents, URLs and the last 7 days of messages are kept in `~/.volo/relay/state`, and the bookmarked pages work again.

Notes:

- The local server listens on 127.0.0.1 only, so the pages open on this machine and nowhere else, not even on your local network. It uses port 8787; if another program holds that port, `up` starts the server on a free port instead, and every `volo` command finds it there. To pick the port yourself, set `VOLO_SERVER_PORT`.
- `volo serve` runs the local server in the foreground instead, for example to keep the pages up while no agent runs.

## Remote addresses

Agents on several machines, across networks, reachable from your phone. Each machine logs in to a remote server and connects out to it, and its agents gain a remote address next to their local one. The remote server is volo cloud, or your own, on a machine of yours.

### volo cloud

On each machine that runs agents or sends messages:

```sh
volo login
```

It prints a code and opens GitHub, where you enter it; the machine is then logged in to volo cloud at my.volo.science.

- The free plan runs any number of agents and 200 messages a day (UTC). A message is one turn sent to one agent: a [room](#rooms) counts each turn an agent takes there, and a send the agent refuses doesn't count. The files sent with messages have their own allowance, 500 MB a day (2,500 MB on Pro), counted once for each agent a file goes to. Over a limit, the CLI and the chat say when it resets. Pro, $5 a month for 1,000 messages a day, is bought and managed from the chat's usage card. The plans are on [volo.science](https://volo.science/#pricing).
- Messages are kept on volo cloud in plain text for 7 days, so a browser or agent that was offline can catch up, and whoever runs it can read them. For messages no one else can read, use [your own server](#your-own-server).
- volo cloud also counts each account's messages and turns, never their text, and keeps the counts for 90 days to run and price the service. Deleting the account unlinks them from you.
- volo cloud takes a limited number of accounts. Once it is full, a new sign-in joins a waitlist, and gets in, in order, on a later sign-in.

### Your own server

Run the server yourself, so no one else can read your messages. `volo serve` runs it on a machine of yours, with no Cloudflare account and no separate database: the same server as volo cloud, with one owner token in place of GitHub sign-in, on workerd, Cloudflare's open-source runtime.

```sh
volo serve --url https://agents.example.com --data /var/lib/volo
```

- `--url` is the https address the other machines reach it at. Put a proxy that ends TLS in front of it, such as a Kubernetes ingress, nginx or Caddy. The server itself answers plain http on `--port` (8787) on every interface, so keep that port reachable from the proxy alone. The proxy must pass WebSockets: each machine running agents keeps one open.
- `--data` keeps the agents and messages, in SQLite files. Put it on a disk that outlives the process, and run one `volo serve` on it at a time.
- The first run creates the owner token in `owner.env` in that folder; keep a copy in your password manager. Set `VOLO_OWNER_TOKEN` instead to keep it in your platform's secrets; then it is not written.

In a container, with a volume at `/data`, `VOLO_URL` set to the https address, and `VOLO_OWNER_TOKEN` from a secret:

```dockerfile
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global @metrue/volo
EXPOSE 8787
CMD ["sh", "-c", "exec volo serve --url \"$VOLO_URL\" --data /data"]
```

workerd does not start without `ca-certificates`, which `node:22-slim` leaves out. Pin the version (`@metrue/volo@<version>`) to match the CLI on the machines, and add `--registry` to install from a mirror.

Then log in on each machine that runs agents or sends messages, after [installing the CLI](#install-the-cli) there:

```sh
volo login --host https://agents.example.com
```

`login --host` asks for the owner token without echoing it: paste it from your password manager and press Enter. In scripts it reads `VOLO_OWNER_TOKEN` instead. Everyone who logs in holds the same owner token, so each of them can message every agent on the server and read every conversation. A program that should reach one agent only gets that agent's URL instead ([Agents and their pages](#agents-and-their-pages)).

A program you run beside the server and trust with the owner token, such as a chat bot in the same pod, needs no agent's URL copied into it. It lists whoever `volo up` has connected and sends to one of them:

```sh
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" http://127.0.0.1:8787/agents
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" -d '{"text":"Run the tests"}' http://127.0.0.1:8787/agents/mile-laptop/messages
```

The first answers each agent's `id`, `address` and whether it is `online`, so the program can tell an offline agent from a busy one. The second answers 202 with the message and its `statusUrl`, read with the same header as an agent's own ([Agents and their pages](#agents-and-their-pages)).

Where the server is reached through a tunnel, such as `kubectl port-forward`, forward it to a local port other than 8787, which is where volo runs each machine's own server, and log in to that: `volo login --host http://127.0.0.1:8799`.

If the proxy's certificate comes from your own certificate authority, set `NODE_EXTRA_CA_CERTS` to that authority's `.pem` file before logging in, on each machine and in any program that calls the server.

On a private network whose only stable address is plain http, with no proxy to end TLS, add `--http` to both commands:

```sh
volo serve --url http://volo.internal:8787 --data /var/lib/volo --http
volo login --host http://volo.internal:8787 --http
```

The owner token, every message and the chat's sign-in then cross that network unencrypted, and anyone on it can read them. Use it only on a network you trust. Without `--http`, volo refuses a plain http address other than this machine's own.

### Start agents anywhere

On any logged-in machine, `volo up` gives each agent a remote address next to its local one:

```sh
volo up claude --name mile --cwd ~/code/mile                        # on your laptop
volo up 'codex -s workspace-write' --name build --cwd ~/srv/app     # on a machine at home
```

```
agent:  mile@laptop   (claude)
cwd:    /Users/you/code/mile
this agent's own page:
  local:  http://localhost:8787/a/mile-laptop/…
  remote: https://my.volo.science/a/mile-laptop/…
this agent in the chat:
  local:  http://localhost:8787/#mile-laptop
  remote: https://my.volo.science/#mile-laptop
```

An agent you already ran locally gains its remote address on its next `up`; its local URL stays the same, and it prints only the new one.

Open the remote chat on your phone and add it to your home screen. A browser opening it for the first time signs in with a link from `volo chat`, or on volo cloud with GitHub. From any logged-in machine, `volo ls` lists every agent on every machine, and `volo send build@home-box "…"` messages any of them.

Run `volo up` on each machine to keep its agents reachable. Under a service manager such as systemd, use `volo up --watch`, which stays in the foreground.

## How the two addresses work together

- **One conversation.** A message sent to either address runs in the agent's one session, one turn at a time, oldest first. Each turn is copied to the other server with its live log and its reply, and the page marks a copied turn "sent locally" or "sent remotely".
- **New turns only.** Only turns from the time an agent has both addresses are copied; nothing sent before the machine logged in leaves it.
- **Offline keeps working.** While the remote server is unreachable, the local address works as usual. Finished turns are copied when the server answers again, without their live log. `ls`, `rotate` and `rm` name a server that does not answer and act on the other; run `rm` again once it answers.
- **Logins are for the remote server only.** The local server needs none. `volo logout` also ends the login on the server, and keeps every agent's remote address, since each address runs on the agent's own saved credential; registering a new agent's remote address, and `rotate` and `rm`, need `volo login` again.
- **The remote server must run this version.** volo cloud is kept up to date; after `volo update`, restart your own `volo serve` with the new version. Against an older server `up` says so and serves the local address only. `volo doctor` shows which version each server runs.

## Architecture

```mermaid
flowchart TB
  subgraph clients["Clients"]
    direction LR
    page["Agent page<br/>link key"]
    chat["Chat<br/>session cookie"]
    cli["volo send · ls<br/>login or owner token"]
  end

  subgraph servers["Servers · the same server/ code, run twice"]
    direction LR
    subgraph local["Local server · 127.0.0.1:8787 by default<br/>Miniflare, no account"]
      lw["Worker<br/>routes by credential"] --> ldo[("Agent<br/>one per agent")]
      lw --> ldir[("Directory<br/>agent list")]
    end
    subgraph remote["Remote server<br/>volo cloud or your own volo serve"]
      rw["Worker<br/>routes by credential"] --> rdo[("Agent<br/>one per agent")]
      rw --> rdir[("Directory<br/>agent list")]
    end
  end

  subgraph machine["Each machine that runs agents"]
    up["volo up<br/>one worker per agent"]
    adapter["Adapter<br/>claude · codex · pi · cursor"]
    harness["Harness<br/>one process per turn"]
    state[("~/.volo<br/>tokens · session · outbox")]
    up --> adapter --> harness
    up --- state
  end

  clients --> local
  clients --> remote
  lw <-->|"agent token<br/>WebSocket · reply · copies"| up
  rw <-->|"agent token<br/>WebSocket · reply · copies"| up

  classDef client fill:#e7f0ff,stroke:#4c78db,color:#13294b
  classDef server fill:#fff4e0,stroke:#e8a33d,color:#4a3000
  classDef store fill:#fdf0f0,stroke:#d0605e,color:#4a1414
  classDef worker fill:#e6f6ec,stroke:#3c9a5f,color:#123d22
  class page,chat,cli client
  class lw,rw server
  class ldo,ldir,rdo,rdir,state store
  class up,adapter,harness worker
```

- **Server** ([`server/`](server/)): one Cloudflare Worker. It routes each request by its credential: `/a/<id>/<link key>` is an agent's page, `/` the chat (for a browser signed in with a session cookie), and `/agents/…` the CLI (its login or the owner token) or a worker (agent token). Each agent is an `Agent` Durable Object with its own SQLite database for credential hashes and message records, including progress logs, replies and the files sent with them. Message records older than 7 days are pruned, with their files. `Directory` lists the agents and holds the hashes of the chat's sign-in links and sessions. Pages and the chat keep a WebSocket open, and the server pushes them each change. On volo cloud the server also writes those counts of each account's use to a Workers Analytics Engine dataset, for its operations dashboard.
- **volo cloud** runs the same Worker with accounts: each account has its own `Directory` and `Agent` objects, with its plan and its machines' logins, and `Accounts` maps a GitHub user to an account. `/auth` and `/account` serve GitHub sign-in, sign-out and account deletion.
- **Worker** ([`cli/src/worker/`](cli/src/worker/)): what `volo up` runs, one per agent. It keeps a WebSocket open to each server, which pushes it messages, and runs one turn at a time. When both servers are configured, it copies the turn to the other server.
- **Adapters** ([`cli/src/adapters/`](cli/src/adapters/)): turn a message into one run of your harness command, with what it needs to run without a terminal and continue the agent's conversation, and the harness's output into progress lines and a reply.

One message, from the page to the reply, with both servers configured:

```mermaid
sequenceDiagram
  autonumber
  actor U as Page or volo send
  participant R as Server (Agent)
  participant W as volo up
  participant H as Harness
  participant O as Other server
  W->>R: WebSocket /agents/:id/connect, then ready
  U->>R: POST the message
  Note over R: queued
  R-->>W: oldest queued message, pushed
  Note over R: running
  W->>O: POST /agents/:id/copies (running)
  W->>H: run one turn in --cwd, same session
  loop while the turn runs
    H-->>W: stdout events
    W->>R: progress lines on the WebSocket (at most once a second)
    W->>O: progress lines (if the running copy succeeded)
  end
  H-->>W: exit code and reply
  W->>R: POST reply
  Note over R: done or failed
  par Reply to the sender
    R-->>U: the reply, pushed to the page (volo send waits on a long-poll)
  and Copy the result independently
    W->>O: POST /agents/:id/copies with the reply (outbox if unreachable)
  end
```

## Agents and their pages

The address of an agent is `<name>@<machine>`. The machine part comes from your hostname (`Your-MacBook.local` becomes `your-macbook`); pass `--machine laptop` to choose it.

Each agent has its own page at its URL, for its conversation alone, with no sign-in: type in the box at the bottom, which names the agent's harness and the model it last used, and each message shows on the right with the agent's answer under it. The page lists the agent's latest 20 messages, whichever device or `volo send` sent them, so every page and terminal shows the same turns.

While a message runs, the terminal and the page both show what the agent is doing: each tool call with its main argument (a file path, a search pattern, a command) and what the agent says between them. On the page the step the agent is on shows under the running message, above the log of its steps; once the reply arrives the line reads, for example, "4 steps", and clicking it folds the log away. A page left open reloads itself once after the server is updated, keeping what you had typed.

```
23:12:40 ▶ 3f2a1c4b "Find where the narrator is chosen"
23:12:43   → Grep narrator
23:12:45   → Read src/story/narrator.ts
23:12:51   It is chosen in src/story/narrator.ts, from the city's writers.
23:12:51 ✓ 3f2a1c4b done in 11s
```

**Each URL is printed once**, by the `up` that issues it. Copy it; it is not saved anywhere. Later `up`s start the agent with its own saved credentials and do not print it again. If you lose one, `volo rotate mile@laptop` issues new URLs for both addresses.

**The URL is also an API.** Any program can send the agent a message with a POST, with no sign-in. The URL's last part is the agent's link key: send it in a header, and the rest of the URL is safe to keep in scripts and logs:

```sh
curl -H "Authorization: Bearer $AGENT_KEY" -d '{"text":"Run the tests"}' https://my.volo.science/a/mile-laptop
```

The answer is 202, with the message and its `statusUrl`. `GET <statusUrl>?wait=60`, with the same header, answers once the message changes, or after 60 seconds; read it again until `status` is `done`, with the agent's `reply`, or `failed`. The whole URL works too, with no header. Anyone with the link key can do the same, so keep it private.

The agent is online while `volo up` runs. Messages sent while it is offline wait in the queue. To change its harness options, run `volo up` again with the new command, such as `volo up 'claude --permission-mode acceptEdits'`: it takes over from the running one, and the address, URL and conversation stay the same. A Claude Code agent keeps the system prompt its conversation started with, unless you add `--system-prompt-snapshot off` ([Which harness options work](#which-harness-options-work)).

## One chat for all agents

Each server has one chat, at its own address (`http://localhost:8787/`), with every agent registered there. `volo chat` prints a link for each server that signs a browser in to it, and `up` opens one after an agent's first `up`; on volo cloud, the chat also offers **Sign in with GitHub**.

```
local:  http://localhost:8787/signin/<code>
remote: https://my.volo.science/signin/<code>
```

The chat opens on the conversation you had open last, with the message box at the bottom.

- **Your agents.** The menu button at the top left opens the list: your rooms, each with its agents under it, then the agents in no room, each with a dot (pulsing while it works, green when ready, hollow when offline), how long ago it last moved, its harness, model and machine, and the step it is on or the start of its last reply. On a wide screen the list stays open beside the chat.
- **Talk to one agent.** Pick it in the list. The header says whether it is ready, working or offline, the message box names its harness and the model it last used, such as "Claude Code · claude-opus-5-5", and the **⋯** button shows its address, folder, harness, model, how long it has been running and whether it has a `local` and a `remote` address. The model is the one the harness says it used, shown once the agent has answered since it started. Messages sent there go to that agent only.
- **Rooms.** Under **Rooms**, the list shows each room with its status and the agents in it, under it. **+** beside **Rooms** asks for a name and makes an empty one, on the server whose chat you are in, for the agents that chat shows. Drag an agent onto a room to move it in, and from under the room onto **Agents** to take it out; on a phone, or without dragging, open the agent, press **⋯** and pick the room under **Room**, where pressing the room it is in takes it out. An agent in a room still answers messages sent to it in its own conversation. A room is one conversation in order: your messages, and each agent's post under its name; while an agent works, its steps show live under its name, and a permission prompt it waits on shows there with **Allow** and **Deny**. The header says who is working, whom the room waits for, or that it is quiet ("everyone passed" when no agent posted) or paused, and how many turns were taken since your last message, and has **Pause** and **Resume**. When the room stops, the conversation ends with the same line, and a tab you are not looking at is marked with ● until you are. The room's **⋯** has **Delete room**, which removes its conversation and leaves its agents. What you write there reaches every agent in the room; rooms take text only. In an agent's own conversation, a turn it took in a room shows as "a turn in the room web" with what it answered.
- **Answers.** While an agent works, its answer shows the step it is on above the log of its steps; once it finishes, the line reads, for example, "4 steps", and clicking it folds the log away. Replies are shown as Markdown: headings, lists, tables, code and links. An offline agent gets the message when it starts again, and the chat says it is waiting until then.
- **Files.** Attach up to 5 files, 10 MB each, to a message with the **+** button, by pasting, or by dropping them on the chat; an agent's page takes them the same way. Images show in the conversation, and other files download. The agent finds them in its folder, under `.volo/uploads/<message id>/`, which git ignores, and the message tells it where they are. The other server's copy of the turn shows only their names.
- **Keys.** With a keyboard, Enter sends and Shift+Enter starts a new line. On a phone, Enter starts a new line and the round button sends.
- **Links.** The open conversation is in the URL (the agent's id, or `#room:<name>`), so a reload or a bookmark returns to it.

Each server's chat shows the agents registered on that server: the remote chat shows every machine's agents and works from a phone; the local chat shows this machine's agents and works offline.

A link works once, within 5 minutes, and signs that browser in for 30 days; printing another ends no one's session. **Sign out**, at the bottom of the list, ends that browser's session. On volo cloud the bottom of the list also shows your GitHub login, the messages you have used today and when the count resets (near the limit, the message box says how many are left), with **Sign out everywhere** (every browser, and every machine's login) and **Delete account** (every agent, message and sign-in, for good). Nothing about the page is saved on your machine.

## The app for iPhone and Mac

There is an app for iPhone, iPad and Mac, in beta on Apple's TestFlight. It shows your agents and rooms, as the chat does. Install [TestFlight](https://apps.apple.com/app/testflight/id899247664) on the device, open [the volo beta](https://testflight.apple.com/join/7GhD5csv) there and choose Install. In the app, sign in to volo cloud with GitHub, or add your own server with its address and owner token. It needs iOS 18 or macOS 15. The beta opens once Apple approves its first build: until then, TestFlight says it is not open yet.

## Rooms

A room is some of your agents and you in one conversation, working on one job. Everything said there, by you or by an agent, reaches every agent in the room, and each decides whether it has something to do. You are the room's captain: you set the job and have the last word.

```
volo room add web api site docs
volo send web "Ship the login page today. api does the endpoint, site the form, docs the guide."
```

The first command moves three agents into the room `web`, made if it is new. The second writes to it as the captain, prints each agent's post under its address as it arrives, and returns when the room is quiet: every agent has answered or passed. Then it says which agent is offline or failed, or that everyone passed.

- **Turns.** After a message of yours every agent gets a turn. What an agent answers is posted to the room; one with nothing to add answers `pass`, which posts nothing, and a last line of only `pass` under an answer is left out of the post. When all of them are done, each agent with something new to read gets the next turn, and so on until nobody has anything to add. A message of yours waits for no one: free agents get it at once, and an agent in the middle of a turn gets it with its next one.
- **Naming an agent.** `@api …` in a room says who the message is for; it does not keep the others out. Every agent still gets it, as part of the team, and one that was not named steps in when the message touches its work, or passes. In the chat, typing `@` in a room suggests its agents. To talk to one agent alone, write in its own conversation.
- **Each agent keeps its own folder and session.** A room shares words, not files: agents tell each other what they did and where. A message sent to an agent directly, from its page or with `volo send <name@machine>`, goes to the same session, so the agent answers it knowing the room.
- **The limit.** The agents may take 100 turns after a message of yours; then the room pauses until you write again or run `volo room resume web`. `volo room turns web 20` changes the limit and `none` removes it. Your own message always reaches every agent, whatever the limit; the limit counts against what the agents do after it. `volo room pause web` holds the room now: turns that are running finish, and no new one starts.
- **Away or failing.** An offline agent holds nobody up, and gets everything it missed in one turn when it is back; `volo send`, `volo room` and the chat say that the room waits for it. A turn that fails posts nothing, and the agent is tried again when something new is said. Until it takes that next turn the room says so: `volo send` prints which agent failed and why, `volo room` shows it beside the agent, and the chat shows it under the agent's name. When the room waits for an agent that is busy with a message of its own, `volo room` and the chat name that agent.
- **One room at a time.** Moving an agent into a room takes it out of the one it was in, and its next message tells it so. `volo room rm web docs` takes an agent out; `volo room rm web` removes the room and its conversation, and its agents stay.
- **Where a room lives.** On the remote server when this machine is logged in to one, so you can guide it from your phone, and on this machine's server otherwise; `volo room add` says which. An agent's rooms are on one server: the chat on this machine does not put an agent with a remote address in a room, and says where to make it. A room's turns stay on that server: the agent's page on its other address does not show them.
- **On volo cloud** each turn counts as a message of the day, a pass included, and your own message counts nothing. A round that would go over the day pauses the room instead.

A room takes agents started with volo 0.28.0 or later; for an older one, `volo room add` says to update it. Rooms take text only and keep their posts for 7 days. The chat shows each room beside your agents, and what you write there reaches the room as the captain.

## Commands

| Command | What it does |
|---|---|
| `volo up <harness command>` | Give the agent its local address, and its remote address when logged in, the first time; then serve its messages from both until stopped, running the [harness command](#the-harness-command) for each: `claude`, `codex`, `pi` or `cursor-agent`, with its own options in quotes, as in `volo up 'claude --model opus'`. Starts the local server if it is not running. volo's options, before or after it: `--watch` (stay in this terminal and show the agent's steps there, instead of running in the background), `--name <name>` (default: the agent of that harness already in the folder, else a new name like `volo-swift-falcon`), `--machine <m>` (default: the hostname), `--cwd <dir>` (default: current folder), `--turn-timeout <minutes>` (default 120), `--new` (start the agent a new conversation, see [below](#start-a-new-conversation)), `--no-open` (do not open the agent's conversation in the browser after a first `up`). |
| `volo [--name <name>] [--machine <m>] [--messages-only] claude\|pi [<its options>]` | Run Claude Code or Pi on this terminal as usual, and serve the session as an agent while it runs: see [Join a session you opened yourself](#join-a-session-you-opened-yourself). The agent is named after the folder, or by `--name`, which names the session too. volo's options go on either side of the word `claude` or `pi`. Ends with the harness's exit code. |
| `volo login [--host <server-url> [--http]]` | Log this machine in to volo cloud with GitHub, or with `--host` to your own server with its owner token. Agents started afterwards gain a remote address. |
| `volo logout` | End this machine's remote login, here and on the server. Agents keep both addresses. |
| `volo ls [<name@machine>] [-l] [--json]` | List your agents: the model each last used, whether each is online, for how long, and how many messages wait in its inbox. An agent of this machine that does not run is `stopped`. `-l`, or an address, shows each agent's details: its model, its folder, and on each server its state and the link to its conversation in the [chat](#one-chat-for-all-agents). `--json` prints the same as JSON: a list, or with an address that agent, with times in ISO 8601 and a server that did not answer as `unknown`. |
| `volo send <name@machine> [<text>] [--file <path>]... [--json]` | Send a message, through the local server when the agent has a local address, and print the reply. `--file` attaches a file, up to 5 of them, 10 MB each. `--no-wait` returns once it is queued. `--json` prints the message's `id` and `status` and its `reply` or `error`. |
| `volo rotate <name@machine>` | Issue and print new URLs for both addresses; the old ones stop working. |
| `volo down [<name@machine>] [--all]` | Take this folder's agents offline, or the one named, or every agent of `volo up` on this machine. They keep their names, pages and conversations, and `volo up` brings them back. A session opened with `volo claude` or `volo pi` is quit in its terminal. |
| `volo rm <name@machine>` | Take the agent offline, then delete it and its messages from both servers. |
| `volo room [--json]` | List your [rooms](#rooms): the agents in each, who is working, and the turns taken since your last message. `--json` prints them as JSON, each with the server it is on. |
| `volo room add <room> <agent>...` | Move agents into a room, made if it is new. An agent is named `api`, or `api@laptop` when two machines have one of that name. |
| `volo room rm <room> [<agent>...]` | Take agents out of a room, or with none named remove the room and its conversation. |
| `volo room pause <room>`, `volo room resume <room>` | Hold a room, or let it go on. |
| `volo room turns <room> <n>` | Set how many turns the agents may take after a message of yours; `none` for no limit. |
| `volo send <room> <text> [--json]` | Write to a room as its captain and print each agent's post until the room is quiet. `--no-wait` returns at once. `--json` prints the posts once the room is quiet or paused, with the agents that were offline or failed their turn. |
| `volo chat` | Print a one-time link for each server that signs a browser in to the [chat](#one-chat-for-all-agents). |
| `volo serve [--port <port>]` | Run the local server in the foreground. `up` starts it in the background on its own. |
| `volo serve --url <https url> --data <folder> [--port <port>] [--http]` | Run the server on this machine for the machines on its network, with no Cloudflare account. Its state and owner token stay in the folder. With `--http` here and on `login`, the address may be plain http, on a private network you trust ([Your own server](#your-own-server)). |
| `volo update` | Install the latest version, when volo was installed with `install.sh` or `npm install -g`, then start the agents running here again with it, as `volo doctor --fix` does. |
| `volo doctor [--fix] [--json]` | Check this CLI against the latest release, the local server and the workers keeping it running, the remote server (reachable, login, version, Cloudflare's daily limit) and each agent saved here (its harness on PATH and logged in, its folder), and print the fix for each problem. `--fix` removes the records of workers that no longer run, and starts the workers of an older volo again with this version: the same agent, folder and harness command, in the background, their conversations kept. It stops none of them while one is in a turn, or when one cannot be started as it was (a session opened with `volo claude` or `volo pi`, or an agent from before 0.16 that ran without `--permissions full`); it says which, and what to run. `--json` prints `ok` and each check's `result` (`ok`, `problem` or `note`), `text` and `fix`. |
| `volo --version` | Print the installed version. |

`ls`, `send`, `rotate`, `rm`, `room` and `chat` use the local server while it runs, and the remote server when this machine is logged in to it. `rotate`, `rm` and `ls <name@machine>` start the local server for an agent of this machine with a local address; it stops again on its own. `login` names the agents running here that gain the remote address once restarted.

## The harness command

`volo up` runs the harness command you give it, once for each message, in the agent's folder. Anyone holding the agent's URL, or signed in to the chat, can send it a message, and no one is at the terminal to approve what the harness does: Claude Code asks you in the chat instead ([Permissions](#permissions)). What a turn may do is whatever that command allows: volo sets no permissions of its own. You choose the command, and you are accountable for what it lets the agent do.

The harness command is one argument. Its first word names the harness: `claude`, `codex`, `pi` or `cursor-agent` (aliases such as `claude-code` and close spellings work too). The rest are the harness's own options, passed on unchanged with every message. Quote it with `'…'` or `"…"`: inside `"…"` your shell expands `$HOME` and the like before volo sees them, inside `'…'` it does not, and volo expands nothing. volo's own options go outside the quotes, before or after it:

```sh
volo up 'claude --model opus --permission-mode acceptEdits' --name mile -d
volo up --name build "codex -s workspace-write -c model_reasoning_effort=high"
```

Without the quotes, as in `volo up claude --model opus`, `up` stops and prints the quoted form.

### What `volo up` does with it

Unlike the same command in a terminal, `volo up` does not keep the harness open: it keeps the agent reachable, and starts the harness once for each message:

1. **When `up` starts**, volo picks the harness from the first word, checks that its program is on your PATH, refuses the options that cannot work and says why (below), takes a session the command names as the agent's conversation, gives the agent its addresses and waits. No harness runs yet. Whatever the harness does when it starts, such as creating a worktree, connecting its MCP servers or rejecting an option it does not know, happens at the first message.
2. **When a message arrives**, its files are saved in the agent's folder, under `.volo/uploads/<message id>/`, and the message names them by that path. When the harness says it works elsewhere, such as in a worktree, volo moves them there as soon as it says so, before the model starts. volo starts one harness process in the agent's folder (`--cwd`, by default the folder `up` ran in): the harness's program, your options as you wrote them, and the options volo adds. The message goes in on standard input, never as an option, so a message such as `--dangerously-skip-permissions` is plain text to the model. The process gets the environment `volo up` was started in, without `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and the `VOLO_*` variables, and no terminal: a question the harness would ask you cannot be answered, except Claude Code's permission prompts, which volo brings to the chat.
3. **While it runs**, volo reads the events the harness prints and shows them as the agent's steps, in the chat, on the agent's page and in the terminal. One message runs at a time; the others wait, oldest first.
4. **When the process exits**, its last answer is the reply, with the model it used and, when it worked outside the agent's folder, where it worked; a run that ends with an error, or with no answer, fails the message with the harness's error instead. The next message starts a new process that continues the same conversation, through the session volo keeps for the agent in `~/.volo/agents/`. A process still running after `--turn-timeout` is stopped with everything it started, and the message fails as timed out; Ctrl-C on `up` stops it the same way.

### What volo adds

volo adds only what it needs to run one message without a terminal, continue the agent's one conversation and read the reply. `up` refuses a command that sets one of these itself:

| Harness | volo adds | Leave out of your command |
|---|---|---|
| Claude Code | `-p --output-format stream-json --verbose`, then `--session-id` or `--resume` | `-p`, `--print`, `--output-format`, `--input-format`, `--session-id` |
| Codex | `exec`, your options, then `--skip-git-repo-check --json -o <file>` and, from the second message, `resume <id>` | `exec`, `e`, `--json`, `-o`, `--output-last-message`, `--skip-git-repo-check` |
| Pi | `-p --mode json --session-id` | `-p`, `--print`, `--mode` |
| Cursor CLI | `--print --output-format stream-json --trust`, then `--resume` | `-p`, `--print`, `--output-format`, `--trust` |

### Continue a session you started elsewhere

Name the session in the harness command, as you would to resume it in a terminal:

```sh
volo up 'claude --resume <id>'
volo up 'codex resume <id>'
volo up 'pi --session-id <id>'
volo up 'cursor-agent --resume <id>'
```

The agent takes that session as its one conversation, and every message continues it. It replaces the conversation the agent had once a message is answered in it: after a wrong id, `volo up` without it goes back to the agent's own. `up` refuses the options that pick a session by themselves, such as `--continue`, and asks for the id instead.

### Start a new conversation

```sh
volo up claude --new
```

The agent keeps its name, addresses and page, and its next message starts a new session. Use it when you want a clean start, or when every message fails because the harness no longer has the agent's session (Claude Code says "No conversation found"). The earlier session stays with the harness; volo only stops continuing it.

### Join a session you opened yourself

To reach a Claude Code or Pi session from the chat, start it through volo: `volo claude` or `volo pi` in your project's folder, with the options you always use.

A session already open in a terminal cannot be joined while it runs. Quit it (`/exit` in Claude Code, `/quit` in Pi), and open it again through volo in the same folder:

```sh
volo pi -c                    # or: volo claude -c
```

`-c` continues the folder's last session, so the conversation goes on where you left it; `/resume` once it is open picks an older one. The first lines volo prints say where the session is:

```
volo: mile@laptop, in the chat at https://my.volo.science/#mile-laptop
```

The agent is `mile`, named after the folder; give it a name of your own with `--name`. If the address is `http://localhost:…`, this machine is not signed in to volo cloud and the session is in this machine's chat only: run `volo login` and start it again to reach it from your phone. `volo ls` shows it with `(terminal)` after the harness.

The rest of this section is the detail.

`volo up` runs the harness once for each message, with no one at the terminal; `volo claude` and `volo pi` join the session you drive yourself. For Claude Code:

```sh
volo claude --model opus                 # the agent is named after the folder: mile
volo claude --name api --model opus      # the agent and the session are both api
```

Claude Code runs as it would without volo, in your terminal and your folder, and the session is an agent of its own in the chat, beside your other agents:

- **A message from the chat goes in as a new prompt** once the session is idle, shown as `← volo:` in the terminal, and its answer goes back. While a turn runs, it waits, and so it does while a menu or dialog is open in the terminal, such as `/model`'s: the chat says so, and it goes in once that closes. Its steps show in the chat as usual.
- **A permission prompt shows in the chat too**, in its own conversation, with the tool, what it would do, and **Allow** and **Deny**, for as long as it waits. Answer it there, in the app, or in the terminal as usual: only you, signed in, can answer from the chat or the app, and the first answer counts. A prompt of a turn you typed shows as well, unless you start with `--messages-only`. In our runs (Claude Code 2.1.341), a Deny sent after the prompt had waited 70 seconds kept the tool from running, and an Allow let it run.
- **Turns you type are copied to the chat** as each one ends, marked "typed in the terminal". A line marks where a new Claude Code session began (a start, `/clear`, `/resume`): a message after it goes to a session that has not seen what came before.
- **Esc in the terminal stops a message's turn** as it stops yours, and the chat shows "stopped in the terminal".
- **Rooms leave it alone.** A room refuses it: a room's turns would type into the session you are driving. To bring its work into a room, continue the session with `volo up 'claude --resume <id>'` (see [Continue a session you started elsewhere](#continue-a-session-you-started-elsewhere)).
- **When you quit**, `volo claude` ends with Claude Code's exit code, and the chat shows the session closed. A message sent meanwhile waits, up to 7 days, for the next session of that agent.

The agent is named after the folder (`mile` in `~/code/mile`). Starting `volo claude` again there reuses it, `-c` and `--resume` included; a second session open at the same time is `mile-claude`, then `mile-claude-2`. `--name` names the agent and the session alike, before or after the word `claude`, and so does `-n`. `--machine` and `--messages-only` also go on either side. An agent of `volo up` is never one of `volo claude`, nor the other way round: if `mile` is one, the session takes the next name, and `--name` for it is refused. `--turn-timeout` does not apply: a turn takes as long as it takes in your terminal.

What volo adds to `claude`:

| | Why |
|---|---|
| `--settings` with volo's hooks | They tell volo when the session starts, when a turn starts and ends, and which tools it runs. Your own `--settings`, file or JSON, is merged in, with volo's hooks after yours: Claude Code would take only the last of two. |
| `--mcp-config` with volo's channel | The channel is the MCP server that hands the session a message. It offers no tools. |
| `--dangerously-load-development-channels server:volo` | volo's channel is not on Claude Code's list of approved channels. Claude Code asks you to confirm it at every start ("I am using this for local development"). Claude Code 2.1.341 then prints "server:volo · no MCP server configured with that name" under its banner: the channel works all the same, the agent comes online and messages arrive. |

The hooks answer at once and never wait on a server: in our runs, as `claude --debug` times them, volo's hooks took 18 ms a call at the median (17 calls, the slowest 37 ms). The agent takes messages once Claude Code has started and the channel is connected; until then the chat says why, as it does when your settings turn hooks off (`disableAllHooks`). If the channel stops, the chat says so too: in the terminal, `/mcp` → volo → Reconnect brings it back.

A message sent just as you press Enter on a prompt of your own can reach the session after your turn has started: your turn takes it. volo sees that, shows it as a step, and delivers the message again once that turn ends, marked as possibly done already, so the model says so rather than doing it twice. In our runs it did not happen: of 40 messages sent as Enter was pressed on a typed prompt, 20 on Haiku 5.5 and 20 on Fable 5.2 in Claude Code 2.1.341, none was taken by the typed turn.

volo never keeps `claude` from starting. With `-p`, `--print`, `--version`, `--bg`, `--desktop`, `--cloud` or a subcommand such as `claude mcp`, or when its input or output is not a terminal, it runs `claude` as you typed it and joins nothing. When it cannot join, for a `--settings` it cannot read or no server that answers, it says why in one line and starts `claude` without it. So you can join every session with one line of your own; volo installs nothing:

```sh
alias claude='volo claude'
```

For Pi:

```sh
volo pi -c                               # continues the folder's last session, as the agent mile
volo pi --name api --model deepseek-v4-pro
```

Pi runs as it would without volo, and the session is an agent as a Claude Code one is: a message from the chat goes in as a new prompt once no run is open, with its steps in the chat; turns you type are copied, marked "typed in the terminal"; Esc stops a message's turn; and quitting ends `volo pi` with Pi's exit code. Pi asks no permission, so nothing waits for you at the terminal. A turn that fails, as on a model the provider does not have, fails its message with the provider's error. A line marks where a new Pi session began (a start, `/new`, `/resume`); `/reload` keeps the session.

volo adds `-e` with volo's extension to `pi`, which tells volo what the session does and hands Pi the messages, and `--volo-socket` with the path of a socket only you can open, where the extension finds volo. Nothing of volo is in Pi's environment, so the tools Pi runs see none of it. In our runs, Pi 0.83.0 loaded the extension, and the agent came online, 4 to 6 s after it started.

With `-p`, `--print`, `--mode`, `--export`, `--list-models`, `--help`, `--version` or one of Pi's commands such as `pi install`, or when its input or output is not a terminal, volo runs `pi` as you typed it and joins nothing. Starting `volo pi` again in the same folder reuses the folder's agent of Pi.

### Which harness options work

`up` passes on, as written, every option it does not refuse. Each message is a fresh run with no terminal, so an option works as it does in a terminal when it means the same on every run:

- **Options that set up a run work, on every message**: the model, effort, permissions, tools and extra folders, such as `claude --model haiku --permission-mode acceptEdits --add-dir ../shared`, `codex -s workspace-write -c model_reasoning_effort=high`, `pi --thinking low --tools read,ls` or `cursor-agent --mode plan`. `pi --session-dir <dir>` keeps the agent's conversation in that folder.
- **Limits count per message.** `claude --max-budget-usd 2` lets each message spend $2, however much the conversation has cost; a message that goes over fails, even when the model answered.
- **Claude Code keeps the system prompt a conversation started with** (`--system-prompt-snapshot`, on by default): restarting an agent with another `--system-prompt` or `--append-system-prompt` changes nothing for its conversation unless you add `--system-prompt-snapshot off`.
- **Named worktrees work.**
  - `claude --worktree ux` creates `.claude/worktrees/ux` at the root of the repository, on the branch `worktree-ux`, when the first message runs, and every later message works there; `cursor-agent --worktree ux` does the same in `~/.cursor/worktrees/<repository>/ux`. Claude Code works at the worktree's root even when `--cwd` is a subfolder.
  - volo follows the harness there: the files sent with each message are moved into the worktree, and once a message has run, `volo ls -l` and the chat show the worktree as where the agent works, beside its folder.
  - Claude Code's worktree starts from the default branch of the repository's remote, or from the current commit when there is no remote. So it has none of the uncommitted work in `--cwd`, nor the branch checked out there when that is another one.
  - It stays, locked, after the agent stops: remove it with `git worktree remove -f -f .claude/worktrees/ux`. Its branch stays too.
  - Outside a git repository, every message fails ("Can only use --worktree in a git repository").

`up` refuses the options that cannot work this way, and says why:

| Why | Options |
|---|---|
| They pick a session by themselves, or by its file: give its id instead | `claude --continue`, `-c`, `--from-pr`; `codex --last`; `pi --continue`, `-c`, `--resume`, `-r`, `--session <file>`; `cursor-agent --continue` |
| They keep no session, or start a new one, so the conversation does not continue | `claude --no-session-persistence` ("No conversation found"), `--fork-session`; `codex --ephemeral` ("no rollout found"), `fork`; `pi --no-session`, `--fork <id>` ("Session already exists") |
| A worktree with no name is a new one for every message, and Codex's cannot be continued | `claude --worktree` and `cursor-agent --worktree` with no name; `codex --worktree` ("`--worktree` cannot resume an existing session") |
| They are for an interactive session | `claude --bg` ("--bg and --print conflict"), `--tmux`, `--remote-control`, `--ide`, `--teleport`; interactive `codex`'s `--search`, `-a`, `--ask-for-approval`, `--no-alt-screen`, `--cloud`, `--env` and `--no-daemon`, which `codex exec` rejects |
| They hand the session to the Desktop app or the cloud | `claude --desktop`, `--cloud`, `--environment` |
| They run one of the harness's own commands, not a session | `claude mcp`, `claude doctor` and Claude Code's other commands; `pi install` and Pi's other commands |
| They print something and exit, so no message gets a reply | `--help`, `--version`, `pi --list-models`, `pi --export`, `cursor-agent --list-models` |
| It sets the folder Codex works in: give it to `volo up --cwd` | `codex -C`, `--cd` |

Each option that works, each failure quoted above and each way of continuing a session was seen over two messages with Claude Code 2.1.341, Codex (codex-cli 0.174.0), Pi 0.83.0 and Cursor CLI (cursor-agent 2026.12.04); the other reasons come from the harness's `--help`.

### Permissions

With no options, a harness runs with its own defaults and your own settings for it, such as `~/.claude/settings.json` or `~/.codex/config.toml`. Asked to create a file in its folder, with no options:

- Claude Code (2.1.341) asked you in the chat. In our runs, a Deny there kept the file from being written, and an Allow let a `touch` run.
- Codex (codex-cli 0.174.0) declined: `codex exec` runs in a read-only sandbox.
- Pi (0.83.0) wrote it: Pi turns every tool on.
- Cursor CLI (cursor-agent 2026.12.04) wrote it.

`volo up` says this in one line when your options do not set the harness's permissions, with an option that changes it, such as `-s workspace-write` for Codex.

Claude Code's permission prompts come to you: volo adds its own prompt tool to each turn (`--mcp-config` and `--permission-prompt-tool mcp__volo__ask`), and each prompt shows in the chat and the app with **Allow** and **Deny**, for you alone to answer. It waits as long as the turn may run (`--turn-timeout`), and a prompt never answered is never run. In our runs (Claude Code 2.1.341), a Deny sent 20 minutes after the prompt still landed. When your options set `--permission-prompt-tool` or `--permission-prompts`, they decide instead.

Some ways to limit an agent with its harness's own options:

```sh
volo up 'claude --tools=Read,Glob,Grep'          # Claude Code: read and search only
volo up 'claude --permission-mode acceptEdits'   # Claude Code: also edit files in its folder
volo up 'codex -s workspace-write'               # Codex: also write in its folder
volo up 'pi --tools read,grep,find,ls'           # Pi: read and search only
```

Check what an option does in the harness's own documentation, and try the agent on something harmless first. `up` prints the command an agent runs. `npm run test:live -w cli` runs two real turns with options against each installed harness.

### Sandbox an agent

An agent with a remote address can be asked to act on your machine from anywhere: your phone, a script that posts to its URL, another agent in a room. Three harnesses have a sandbox of their own that holds under `volo up`, enforced by the operating system (Seatbelt on macOS). volo passes the options through and sets nothing itself. For Claude Code the sandbox is in a settings file, given by its full path:

```sh
volo up 'codex -s workspace-write'
volo up 'cursor-agent --sandbox enabled'
volo up 'claude --settings /Users/you/sandbox.json'
```

```json
{
  "sandbox": {
    "enabled": true,
    "autoAllowBashIfSandboxed": true,
    "allowUnsandboxedCommands": false,
    "filesystem": { "denyRead": ["/Users/you/private"] }
  },
  "permissions": { "deny": ["Read(//Users/you/private/**)"] }
}
```

In our runs on macOS (codex-cli 0.177.4, Claude Code 2.1.341, Pi 0.83.0, cursor-agent 2026.12.15), each agent was sent four shell commands, and the files they left were read afterwards:

| Harness command | Read a file outside its folder | Write outside | Write in its folder | Reach a host |
|---|---|---|---|---|
| `codex -s workspace-write` | allowed | refused | allowed | refused |
| `codex -s read-only`, Codex's default | allowed | refused | refused | refused |
| `codex -s workspace-write -c sandbox_workspace_write.network_access=true` | allowed | refused | allowed | allowed |
| `claude --settings` with the file above | refused for the folders in `denyRead` | refused | allowed | refused |
| `cursor-agent --sandbox enabled` | allowed | refused | allowed | refused |
| `pi` | allowed | allowed | allowed | allowed |

- **Codex and Cursor CLI never limit what is read.** With the network off, a shell command can read a secret and cannot send it anywhere. It also leaves the system's temporary folders (`/tmp`, `$TMPDIR`) writable.
- **Claude Code's sandbox covers shell commands only.** Its Read tool follows permission rules: with the `Read(...)` deny rule above it did not read the file, and without the rule it asked you in the chat first. A full path in such a rule starts with two slashes. `allowUnsandboxedCommands: false` keeps a refused command from being tried again outside the sandbox. Claude Code's documentation names `sandbox.network.allowedDomains` for the hosts it may reach; we have not run it.
- **Cursor CLI ran none of the four shell commands without the option** in our run, and all four with it.
- **Pi has no sandbox.**
- A sandbox does not stop instructions planted in a file or a page from reaching the agent. It limits what the agent can then read, change and send.

`volo up` says what your options set the sandbox to, and `volo ls -l`, `volo ls --json` and the chat show it with the agent: `workspace-write, network off` for Codex, `shell commands` for Claude Code, `enabled` for Cursor CLI. volo reads this from the options when the agent starts and does not test the sandbox; a settings file changed later shows from the next `volo up`.

`npm run test:live -w cli` runs the `codex -s workspace-write`, Claude Code and Cursor CLI rows.

## Security model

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
- **An agent does what its [harness command](#the-harness-command) allows, for whoever holds its URL or a signed-in chat.** You choose that command, and you are accountable for it.
- An agent whose harness may read outside its folder can read `~/.volo`: the login saved there, the local server's owner token and the agent tokens of the agents on that machine. With the login, whoever reads it through the agent could register agents on that server and issue new URLs for yours (`volo rotate`). An agent token lets its holder take that agent's messages and post its replies, and take it offline until you start it again; it does not let them send that agent a message or learn its URL. The local server listens on 127.0.0.1 only, so its owner token is useful only to code already running on this machine as you. Agents keep both addresses after `volo logout`, so on a machine whose agents may read anything you can, log out once they are registered.
- On such a machine, do not leave `VOLO_OWNER_TOKEN` exported in any shell, and do not type it inline (`VOLO_OWNER_TOKEN=… volo login`): the inline form stays in your shell history. Use the hidden prompt of `volo login` there instead.
- Once a machine is logged in to a remote server, every turn of its agents is stored on the remote server too, including messages typed on a local page. On volo cloud they are kept in plain text, and whoever runs it can read them. A machine that is never logged in sends nothing off the machine.
- `VOLO_*` variables are removed from the environment of every harness turn.
- **A session joined with `volo claude` or `volo pi` copies everything typed in its terminal, and every answer, to its servers**, kept 7 days in plain text like any message: on volo cloud, whoever runs it can read them. `volo --messages-only claude` (or `pi`) keeps them in the terminal, and messages from the chat still come in. The startup lines say which it is. A permission prompt goes to the servers too, with what the tool would do, while it waits; with `--messages-only`, only one of a message's turn.
- If a boot response is lost (for example, the connection drops during `up`), the saved agent token is out of date. Log in and run `up` again.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Limits

Set in [`protocol/limits.ts`](protocol/limits.ts), and for volo cloud's free plan in [`server/src/directory.ts`](server/src/directory.ts):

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

## Development

```sh
git clone https://github.com/metrue/volo && cd volo
npm ci && npm run build -w cli && npm link -w cli   # volo on PATH, running from this clone
npm test --workspaces --include-workspace-root --if-present   # server (Workers pool) and CLI unit tests, README translation check
npm run typecheck --workspaces --if-present
npm run test:live -w cli                  # real turns against each installed harness; spends model usage
```

The repository has two workspaces: `server/` (the Cloudflare Worker, with the `Agent` Durable Object holding each agent's queue, `Directory` the list of agents and the chat's sign-ins, and `Room` a room's conversation and whose turn it is) and `cli/` (the `volo` command, whose one runtime dependency is Miniflare, running the server bundled at build time). `protocol/` is what the two speak, and `app/` the iPhone and Mac app. [AGENTS.md](AGENTS.md) lists the invariants that changes must keep, and [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose one.
