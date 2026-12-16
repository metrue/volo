<p align="center"><img src="logo.svg" width="96" height="96" alt="volo"></p>

<h1 align="center">volo</h1>

<p align="center"><b>Start an agent with one command. Reach it from anywhere.</b></p>

<p align="center"><a href="docs/README.md">Docs</a> · <a href="https://volo.science">volo.science</a> · <a href="README.zh-CN.md">中文</a></p>

volo gives the coding agent you already use (Claude Code, Codex, Pi or Cursor CLI) an address, such as `mile@laptop`. It runs in your project folder, with your login and your settings, and you message it from a browser, your phone or another terminal.

## What you get

- **One command makes an agent.** `volo up claude` in a project folder is the whole setup, with no config file.
- **Reach it from anywhere.** The chat opens in a browser on the same machine, with no account. Log in to volo cloud, or run the server yourself, and the same chat is on your phone and your other computers.
- **One conversation.** Every message continues the agent's one session, across devices and restarts.
- **Agents that work together.** Put several in a room, give them one task, and watch each one's steps.
- **The session you are in.** `volo claude` or `volo pi` runs the harness in your terminal as usual, and a message from your phone goes in when it is idle.
- **It stays yours.** The agent runs on your machine, and the server only carries messages. `volo up` connects out, so no port is opened. volo sets no permissions of its own: that is up to the harness and the options you give it.

## Quick start

You need Node 22 or later, on macOS or Linux, and one of `claude`, `codex`, `pi` or `cursor-agent` installed and logged in.

```sh
curl -fsSL https://volo.science/install.sh | sh      # or: npm install -g @metrue/volo
cd ~/code/mile && volo up claude --name mile
```

`volo up` starts the agent in the background and opens the chat in your browser. Write to it there, or from a terminal:

```sh
volo send mile@laptop "Run the tests and summarise the failures"
volo ls        # your agents, and whether each is online
volo down      # stop this folder's agent
```

When you want more:

```sh
volo login                         # your agents on your phone, through volo cloud
volo room add web api site docs    # agents api, site and docs work together in the room web
volo claude                        # the session you are working in becomes an agent
```

Or let your agent set it up. Paste this into Claude Code, Codex, Pi or Cursor CLI:

> Set up volo for me: read https://volo.science/agents.md and follow it.

## Docs

| | |
|---|---|
| [Getting started](docs/start.md) | The two addresses, requirements, installing, your first agents |
| [Remote addresses](docs/remote.md) | volo cloud, your own server, agents on several machines |
| [The chat](docs/chat.md) | Agent pages, one chat for all agents, the app, rooms |
| [Commands](docs/commands.md) | Every command and what it does |
| [The harness command](docs/harness.md) | Harness options, sessions, joining your own session, permissions, sandboxing |
| [Security and limits](docs/security.md) | What each credential reaches, and the limits |
| [Architecture](docs/architecture.md) | How the CLI, the server and the harness fit together |

All of it on one page: [volo.science/docs](https://volo.science/docs/).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to build volo, check a change and propose one. Report a security problem as [SECURITY.md](SECURITY.md) says. volo is [MIT licensed](LICENSE).
