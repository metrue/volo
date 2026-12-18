# Local and remote addresses

Like a computer on a network, every agent has an address on each server it is on, and all of them reach the same conversation. Most agents have up to two:

| | Local address | Remote address |
|---|---|---|
| Served by | The local server on the same machine, which `volo up` starts and stops for you | volo cloud at my.volo.science, or your own server on a machine of yours |
| Opens in | Only a browser on that machine (`http://localhost:8787/`) | Any browser, anywhere (`https://my.volo.science/`) |
| Account needed | None | A GitHub account for volo cloud; none for your own server |
| The agent has it | Always | Once its machine is logged in with `volo login` |

Both servers run the same code ([`server/`](../server/)). A message sent to either address runs in the agent's one session, and each turn is copied to the other server, so both show the same turns. Start with local addresses alone; add a remote one when you want agents on more than one machine, or on your phone. An agent can also be on [several servers](remote.md#an-agent-on-several-servers).


# Requirements

- Node 22 or later.
- On each machine that runs agents, the harness's binary on your PATH and logged in: [`claude`](https://code.claude.com), [`codex`](https://github.com/openai/codex), [`pi`](https://github.com/badlogic/pi-mono) or [`cursor-agent`](https://cursor.com/install). `volo up` and `volo doctor` ask Claude Code, Codex and Cursor whether they are logged in, and when one says it is not, name the command that logs it in; Pi has no such command to ask.
- For a remote address only: a GitHub account for volo cloud, or for your own server a machine the others can reach over https.


# Install the CLI

On each machine that runs agents or sends messages:

```sh
curl -fsSL https://volo.science/install.sh | sh
```

This installs `volo` in `~/.local/bin` after checking the download against its published checksum. It needs Node 22 or later, on macOS or Linux (x64 or arm64, glibc). `volo update` installs the latest version later. With npm instead: `npm install -g @metrue/volo`; `volo update` works there too. `volo uninstall` removes it again, with everything volo keeps here and on its servers.

**Or ask your agent.** Paste this into Claude Code, Codex, Pi or Cursor CLI, and it installs volo, starts an agent and checks that it answers, asking you before anything that needs your say:

> Set up volo for me: read https://volo.science/agents.md and follow it.

[agents.md](https://volo.science/agents.md) is written for agents: the steps, the rules (an agent never handles your tokens), and what each command prints with `--json`. It is also a skill, which the agent can keep in its harness's skills folder.


# Basic usage: local addresses

Several agents on one laptop, each in its own folder, driven from the chat on that laptop. No account needed.

**1. Start your agents.** `volo up` starts one in the background and returns. The shortest form starts one in the current folder, with the harness's own defaults and a name like `volo-swift-falcon` that the next `volo up claude` in that folder reuses:

```sh
cd ~/code/app && volo up claude
```

```
agent:  volo-swift-falcon@laptop   (claude)
cwd:    /Users/you/code/app
this agent's own page:
  local:  http://localhost:8787/a/volo-swift-falcon-laptop/…
this agent in the chat:
  local:  http://localhost:8787/#volo-swift-falcon-laptop
In the background (pid 4242), logging to ~/.volo/logs/volo-swift-falcon-laptop.log. "volo down volo-swift-falcon@laptop" stops it.
```

volo's options choose the name and folder. The harness's own options go in quotes with its name ([The harness command](harness.md#the-harness-command)):

```sh
volo up claude --name app --cwd ~/code/app
volo up 'codex -s workspace-write' --name site --cwd ~/code/site
```

The first `up` starts the local server in the background, with Cloudflare's local runtime (Miniflare) that the CLI installs; the other agents share it. It runs only while an agent runs here, logged in or not, and stops about 30 seconds after the last one. Its log is `~/.volo/relay/relay.log`.

**2. Talk to them in the chat.** `up` prints the link to that agent's conversation in the chat, and `volo chat` prints a link that signs a browser in; bookmark the chat, since every agent you start joins it. A message there goes to that agent; its steps show under it as it works, then its reply. To talk to several agents at once, put them in a [room](chat.md#rooms). Each agent also has its own page, printed only on its first `up` (see [Agents and their pages](chat.md#agents-and-their-pages)), and `volo ls app@laptop` shows its details and the link to its conversation in the chat.

**3. Use the terminal too**, if you like:

```sh
volo ls                               # every agent, its model, whether it is online, its uptime and its inbox
volo send app@laptop "Run the tests and summarise the failures"
```

**To stop**, run `volo down` in the agent's folder, `volo down <name@machine>` for one agent, or `volo down --all` for every agent on this machine. Each agent logs to `~/.volo/logs/<name>-<machine>.log`: `volo logs` in its folder prints the end of it, and `volo logs -f` follows it. To keep an agent in its terminal instead, showing its steps there until Ctrl-C, add `--watch` to `volo up`. The local server stops on its own about 30 seconds after the last agent. **To come back later**, run the same `volo up` commands: agents, URLs and the last 7 days of messages are kept in `~/.volo/relay/state`, and the bookmarked pages work again.

Notes:

- The local server listens on 127.0.0.1 only, so the pages open on this machine and nowhere else, not even on your local network. It uses port 8787; if another program holds that port, `up` starts the server on a free port instead, and every `volo` command finds it there. To pick the port yourself, set `VOLO_SERVER_PORT`.
- `volo serve` runs the local server in the foreground instead, for example to keep the pages up while no agent runs.
