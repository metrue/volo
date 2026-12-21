<p align="center"><img src="logo.svg" width="96" height="96" alt="volo"></p>

<h1 align="center">volo</h1>

<p align="center"><b>Start an agent with one command. Reach it from anywhere.</b></p>

<p align="center"><a href="docs/README.md">Docs</a> · <a href="https://volo.science">volo.science</a> · <a href="README.zh-CN.md">中文</a></p>

volo makes the coding agents on your own machine reachable from anywhere, at any time. Run Claude Code, Codex, Pi or Cursor CLI as you already do, and one command gives it an address, such as `app@laptop`. It keeps running in your project folder, with your login and your settings, and you message it from a browser, your phone, another terminal or any script.

## Quick start

You need Node 22 or later, on macOS or Linux, and one of `claude`, `codex`, `pi` or `cursor-agent` installed and logged in.

```sh
curl -fsSL https://volo.science/install.sh | sh      # or: npm install -g @metrue/volo
volo login                                           # optional: reach your agents from anywhere through volo cloud
cd ~/code/app && volo up claude --name app
```

`volo up` starts the agent in the background. It has a local address on this machine and, once you are logged in, a remote one that works from anywhere:

```text
$ volo ls app@laptop
app@laptop
  harness:         claude
  folder:          /Users/you/code/app
  status:          online, up 5s, 0 in inbox
  local:           online  http://localhost:8787/#app-laptop
  my.volo.science: online  https://my.volo.science/#app-laptop
```

Open the remote link on your phone to chat with it, or message it from a terminal or a script. Its address works like an API: `$AGENT_KEY` is the end of the agent's page URL, which its first `volo up` prints.

```sh
volo send app@laptop "Run the tests and summarise the failures"
curl -H "Authorization: Bearer $AGENT_KEY" -d '{"text":"Run the tests"}' https://my.volo.science/a/app-laptop
```

The POST answers with the message's `statusUrl`; `GET` it, with `?wait=60`, for the reply ([Agents and their pages](docs/chat.md#agents-and-their-pages)). `volo down` stops this folder's agent.

When you want more:

```sh
volo room add web api site docs    # agents api, site and docs work together in the room web
volo claude                        # the session you are working in becomes an agent
```

Or let your agent set it up. Paste this into Claude Code, Codex, Pi or Cursor CLI:

> Set up volo for me: read https://volo.science/agents.md and follow it.

## What you get

- **Every agent, reachable from anywhere.** Each agent has an address, and you reach it from a browser, your phone, a terminal or a script, at any time. Messages sent while it is offline wait in its inbox.
- **The harness you already use.** Claude Code, Codex, Pi or Cursor CLI, with its own options: `volo up 'claude --model opus'`. No config file.
- **One conversation.** Every message continues the agent's one session, across devices and restarts.
- **Agents that work together.** Put several in a room, give them one task, and watch each one's steps.
- **The session you are in.** `volo claude`, `volo pi` or `volo cursor` runs the harness in your terminal as usual, and a message from your phone goes in when it is idle.
- **It stays yours.** The agent runs on your machine, and the server only carries messages. `volo up` connects out, so no port is opened. Local use needs no account; for the remote address, use volo cloud or run the server yourself. volo sets no permissions of its own: that is up to the harness and the options you give it.

## Docs

- [Getting started](docs/start.md): the two addresses, requirements, installing, your first agents
- [Remote addresses](docs/remote.md): volo cloud, your own server, agents on several machines
- [The chat](docs/chat.md): agent pages, one chat for all agents, the app, rooms
- [Commands](docs/commands.md): every command and what it does
- [Channels](docs/channels.md): give an agent more ways in, a folder or a channel of your own, with `--channel`
- [Slack](docs/slack.md): ask in Slack, and the agent the work belongs to answers
- [Agent teams in Slack](docs/agent-team.md): a team of agents takes a feature around a loop in one thread, with people in it
- [The harness command](docs/harness.md): harness options, sessions, joining your own session, permissions, sandboxing
- [Security and limits](docs/security.md): what each credential reaches, and the limits
- [Architecture](docs/architecture.md): how the CLI, the server and the harness fit together

All of it on one page: [volo.science/docs](https://volo.science/docs/).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to build volo, check a change and propose one. Report a security problem as [SECURITY.md](SECURITY.md) says. volo is [MIT licensed](LICENSE).
