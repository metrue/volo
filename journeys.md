# volo: what it does, and how we check it

This file lists what volo gives its users, the journeys through which they get it, and how each journey is checked. It is the list a release is validated against, and the list quality work starts from.

A journey passes only when the running product shows the result: the installed CLI, a server that answers, the chat in a browser, the app on a device. A green build and passing unit tests explain a result. They do not pass a journey.

## What volo gives its users

volo's core is three capabilities, and quality work starts with them:

1. **An agent from any native harness, reachable from anywhere**: B, C, F, I and J, through journeys 1, 2, 5, 8 and 10.
2. **Agents in a team** that organise themselves, or that you guide as the captain: H, through journey 7.
3. **A session you work in yourself, reachable from volo**: G, through journey 6.

The rest supports them. The app (L) is one more way to reach agents from anywhere; for now the chat in a browser and the CLI come first.

| | Capability | Where the user meets it |
|---|---|---|
| A | Install and update the CLI on macOS and Linux | `install.sh`, npm, `volo update` |
| B | Turn a coding CLI (Claude Code, Codex, Pi, Cursor CLI) into an agent with an address, in its own folder | `volo up` |
| C | Message an agent and watch it work: steps as they happen, then the reply | the chat, the agent's page, `volo send`, a POST to its URL |
| D | One chat for all agents: each agent's state, model and folder, and the rooms they are in | the chat |
| E | Send files with a message | the chat, the page, `volo send --file` |
| F | Keep the harness's own options and sessions: model, permissions, resume, a new conversation, worktrees | the harness command |
| G | Reach a session you are working in yourself | `volo claude`, `volo pi` |
| H | Put agents in a room to work on one job together | `volo room`, the chat |
| I | Reach agents from anywhere, on any machine, with no ports to open | volo cloud, your own server |
| J | One conversation on both addresses, and local use that keeps working offline | local and remote servers |
| K | An account with a free plan, and Pro | volo cloud |
| L | A native app for iPhone and Mac, with a notification when an agent replies | TestFlight |
| M | Look after agents: list, inspect, rotate a link, remove, diagnose | `volo ls`, `rotate`, `rm`, `doctor` |
| N | Find out what volo is and how to start, in English and Chinese | volo.science, the READMEs and `docs/` |

## How a line is checked

Every line of a journey names how it is checked:

| Tag | Means | Runs |
|---|---|---|
| `ci` | A test in the repository drives it: the server and CLI suites, the smoke test on the packed CLI, the install test, the chat test in headless Chrome, the app's tests against a local server | On every pull request and in every release (`package`, `verify`) |
| `live` | The live suite drives real harnesses with real model calls: `npm run live -w cli`, which records the result on the commit | By hand, on the owner's accounts. Not in CI |
| `hand` | Someone walks it on the running product and looks | By hand |

The tags were set on 2026-12-13 by reading what each suite's tests are named, not by auditing every line against a test. A line tagged `ci` that no test drives is a mistake in this file: change the tag, or write the test.

A `hand` line is exercised only by doing what the line says: a click is a real click in a real browser, a tap is a tap in the app. Calling the route the button calls proves the route and nothing about the button.

## The journeys

### 1. Install

Someone who has never used volo installs it. Capability A.

- `curl -fsSL https://volo.science/install.sh | sh` installs `volo` in `~/.local/bin`, and `volo --version` prints the release's version. `ci` (install test, against the site Worker in Miniflare), `hand` after a release, against volo.science
- A download whose checksum is wrong installs nothing. `ci`
- `npm install -g @metrue/volo` installs the same version. `ci` (smoke test, from the packed tarball), `hand` after a release, from npm
- `volo update` moves an older install to the latest version. `ci`
- The prompt on the landing page and in the README, pasted into Claude Code, Codex or Pi, has the agent follow https://volo.science/agents.md: it installs volo, or updates an older one, starts an agent, gets its reply, and gives the user the chat link and how to stop it, asking before anything that needs their say and handling no token. `hand`, with each harness in a scratch home: on 2026-12-15 Claude Code (from no volo, and from 0.37.4), Codex in its sandbox, and Pi each finished in under 130 s

### 2. The first agent

No account. One machine. Capabilities B, C.

- `volo up claude` in a project folder prints the agent's address, its folder and its page, and opens the chat in the browser. `ci` for what it prints, `hand` for the browser opening
- `volo up` says in one line how the harness handles permissions, unless the options set them, and warns, with the command to run, when Claude Code, Codex or Cursor says it is not logged in; `volo doctor` says the same. `ci` (stand-in harness), `hand` for each harness's own status command
- A message from the chat shows the agent's steps while it works, then the reply as Markdown. `ci` (chat test) for the step line and the reply, `hand` for the steps while it works and the Markdown
- `volo send <name@machine> "…"` prints the same reply, and `volo ls` shows the agent online. `ci` (stand-in harness), `live` for Claude Code, Codex and Pi through `volo up`; Cursor CLI's run has not passed yet (#174)
- The agent's own page opens without a sign-in and shows the same conversation. `ci` that it answers, `hand` that it reads right
- A POST to the agent's URL, or to the URL without its key and the key in an `Authorization` header, answers 202 with a `statusUrl` that leads to the reply. `ci` (routes test), `hand` with curl against a local server and volo cloud
- `volo up` returns once the agent is online, with its pid, its log and the `volo down` that stops it, and the agent answers after the launcher has gone. `ci`
- `volo down` in the folder takes its agent offline, and the same `volo up` later brings back the same name, address and conversation. `ci` for down, `hand` for the conversation
- `volo up --watch` stays in the terminal and shows the agent's steps there until Ctrl-C. `hand`
- A message sent while the agent is offline waits, and is answered when it is back. `ci`

### 3. One chat for all agents

Two or more agents on one server. Capability D.

- The list shows each room with its agents under it, then the agents in no room, each with its state, harness, model, machine and a preview. `ci` (chat test) for the agents, their harness and the room, `hand` for the state, model and preview
- With nothing open, the chat says to pick an agent or a room; opened again, it shows the last conversation. `ci` (chat test)
- An agent's conversation says whether it is ready, working or offline, and **⋯** shows its address, folder, harness and model. `ci` (chat test) for ready and the address, `hand` for working, offline, folder and model
- A reload returns to the open conversation. `ci` (chat test)
- A sign-in link works once, within 5 minutes; **Sign out** ends that browser's session. `ci`
- The chat is usable at phone width: the list opens from the menu, the box stays above the keyboard. `ci` (chat test) for the menu, the list and the round button, `hand` for the keyboard

### 4. Files

Capability E.

- Up to 5 files of 10 MB go with a message from the **+** button, a paste or a drop; a sixth, or one over the size, is refused with the reason. `ci` (server tests for the limits, chat test for the **+** button), `hand` for a paste and a drop
- The agent finds each file under `.volo/uploads/<message id>/` in its folder and the message names the path. `ci`
- An image shows in the conversation; any other file downloads. `ci` (chat test) for the image, `hand` for the download
- `volo send … --file <path>` does the same from a terminal. `ci`

### 5. The harness command

Capability F.

- Options that set up a run reach the harness on every message: a model, an effort, a permission mode, an extra folder. `live` for Claude Code, Codex and Pi; Cursor CLI's run has not passed yet (#174)
- `volo up` refuses an option volo must set itself, and says which. `ci`
- A session started elsewhere is continued: `volo up 'claude --resume <id>'`, and the same for Codex, Pi and Cursor CLI. `live` for Claude Code, Codex and Pi
- A session the harness does not have fails the message, and the agent keeps its own conversation. `live` for Claude Code, Codex and Pi; for Pi, a session in another folder fails saying where it is. `ci`
- `volo up claude --new` starts a new conversation and keeps the address. `ci`
- A named worktree (`claude --worktree ux`) is where the agent works, and `volo ls -l` shows it. `live`
- A harness's own sandbox holds under `volo up`: `codex -s workspace-write` writes only in its folder and reaches no host, and Claude Code with its sandbox in `--settings` also keeps shell commands and its Read tool out of a denied folder. Cursor CLI with `--sandbox enabled` does the same as Codex. `live` for all three on macOS; `hand` on 2026-12-16 for Pi (no sandbox)
- `volo up` says what the options set the harness's sandbox to, and `volo ls -l`, `--json` and the chat's agent details show it. `ci`; `hand` on 2026-12-16 for the chat
- The model the chat shows is the one the harness used in its last turn. `ci` for parsing, `hand` for real runs
- A Claude Code agent's permission prompt shows in the chat with **Allow** and **Deny**, in its own conversation and in its room under its turn, and the answer reaches the harness. `ci` (chat test) for Allow in its conversation and for Allow and Deny in a room, `live` for the answer

### 6. A session you work in yourself

Capability G.

- `volo claude` starts Claude Code as usual, and the session is an agent in the chat. `ci` (stand-in), `live`
- A message from the chat goes in when the session is idle, and its answer goes back. `live`
- A message sent while a menu or dialog is open in the terminal waits, the chat says why, and it is answered once the dialog closes. `ci`, `live`
- A turn typed in the terminal shows in the chat, marked as typed there. `live`
- A permission prompt shows in the chat and the app with **Allow** and **Deny**, and the answer reaches the session; the terminal's own prompt still works. `live` for the answer, `hand` for the buttons
- Esc stops a message's turn, and the chat says it was stopped in the terminal. `live`
- `/clear` marks a new session in the chat. `live`
- Quitting ends `volo claude` with Claude Code's exit code, and the chat shows the session closed. `ci`, `live`
- `--messages-only` copies nothing typed, and the chat says so. `live`
- The same for `volo pi`: message in, typed turn out, `/new` marked, quit. `live`
- A room refuses the session. `ci`
- When volo cannot join, the harness still starts, with one line saying why. `ci` for settings volo cannot read, `hand` for the rest

### 7. Rooms

Capability H.

- `volo room add web api site` makes the room; `volo send web "…"` prints each agent's post and returns when the room is quiet. `ci` (stand-in), `live`
- Logged in, `volo room add` makes the room on the remote server; an agent with no address there is refused with how to give it one. `ci`, `hand` (against a local stand-in for the remote server)
- An agent is in one room at a time, whichever way it is moved: the CLI refuses one in a room on the other server, and the local server one whose rooms are on the remote server. `ci`
- An agent with nothing to add passes, and nothing is posted. `ci`, `live`
- A room of different harnesses works the same: a Codex agent acts on a Claude Code agent's post, and the room goes quiet. `live`
- An agent started again, with `--new` or a session it continues, is handed the room's rules in its next turn. `ci`
- `@api …` is answered by api; another agent steps in only with what it alone has. `live`
- A failed turn shows in the room with its reason, in `volo send`, `volo room` and the chat. `ci`, `live`, `hand` for the chat
- When the room goes quiet, `volo send` says which agent is offline or failed, or that everyone passed; `volo room` shows an agent that is offline or busy with a message of its own. `ci`
- The chat's room header and the conversation's last line say whom the room waits for ("busy with its own message", "to come online"), or "Quiet: everyone passed"; a tab out of sight is marked with ● when the room stops. `ci` for the wording, `hand` for the line and the mark
- The room pauses at its turn limit; `pause`, `resume` and `turns` do what they say. `ci`
- In the chat: **+** beside Rooms, an agent dragged onto a room and shown under it, a post as the captain, Pause and Resume, "Waiting for api", an agent dragged back onto Agents. `ci` (chat test) for **+**, an agent dragged in and one moved in from **⋯**, both shown under the room, the post, Pause and Resume, and the drag out; `hand` for "Waiting for api"
- An agent taken out of a room is told in its next message that it works on its own again. `ci`, `live` that it then answers instead of passing

### 8. volo cloud

A second machine, or a phone. Capabilities I, J.

- `volo login` prints a code, GitHub takes it, and the machine is logged in. `hand`
- The next `volo up` prints a remote address beside the local one. `ci` (against a local stand-in for the remote server), `hand` on volo cloud
- https://my.volo.science on a phone, signed in with the same GitHub account, shows the agent and takes a message. `hand`
- A turn sent to either address shows on both. `ci`, `hand` on volo cloud
- With the network off, the local address still works; the finished turns are copied when it is back. `ci`
- `volo ls` on any logged-in machine lists every machine's agents. `hand`
- A room made by `volo room add` on a logged-in machine shows in the chat on a phone, and a post there as the captain starts its turns. `hand`
- `volo logout` ends the login and keeps the agents' addresses. `ci`

### 9. Plans and Pro

Capability K. volo cloud's own: its lines are kept and checked with volo cloud, not in this repository. What this repository checks of it is the client's side: the CLI and the chat say what a refused send says. `ci`

### 10. Your own server

Capabilities I, J.

- `volo chat` prints a link that signs a phone's browser in. `ci` for the link, `hand` on a deployed server
- `volo login --host <url>` on a second machine takes the owner token without echoing it. `ci`
- After `volo update`, restarting `volo serve` with the new version updates the server; until then `up` says the server is older and serves the local address only. `ci` for the message, `hand` for the restart
- `volo serve --url <https url> --data <folder>` runs the server with no Cloudflare account, behind a proxy that ends TLS; its agents, messages and owner token outlive a restart, and a machine logged in to it gets agents a POST with the key in a header reaches. `ci`, the smoke test; `hand` behind a TLS proxy and in a container
- `volo serve --url <http url> --http` and `volo login --host <http url> --http` run and reach a server at a plain http address on a private network: an agent answers through it, the owner routes work and the chat signs in; without `--http` both refuse the address. `ci` for the options; `hand` on a LAN address

### 11. The app

Capability L.

- The public TestFlight link installs the app on an iPhone and on a Mac. `hand`
- Sign in to volo cloud: the app shows GitHub's code, GitHub takes it, the list appears. `hand`
- Add your own server with its address and owner token. `ci` for the client, `hand` for the sheet
- The list shows each room with its agents under it, then the agents in no room, with their state. `ci` (against a local server), `hand`
- A message to an agent shows its steps, then the reply; a new reply scrolls into view, and reading further up is left alone. `ci` for the data, `hand` for the screen
- A room with its posts, Pause and Resume. `hand`
- A file goes with a message. `hand`
- Every screen reads right in Chinese. `hand`
- Sign out removes the server and its token from the device. `hand`

### 12. Notifications

Capability L.

- The app asks for notifications after the first message is sent, not at launch. `hand`
- When an agent replies on volo cloud, the device gets "`api@air` replied", with no message text. `ci` for what the server sends, `hand` on a real iPhone
- Tapping it opens that conversation. `hand`
- After sign-out no notification arrives. `ci`, `hand`

### 13. Looking after agents

Capability M.

- `volo ls -l` shows each agent's folder, harness, model, addresses and inbox. `ci`
- `volo rotate` prints new links, and the old ones stop working. `ci`
- `volo rm` takes the agent offline, then removes it and its messages from both servers. `ci`
- `volo doctor` names what is wrong (an older server, a stale worker record, a login that ended) and `--fix` clears what it can. `ci`
- After an update, the agents running here run the new version without being started by hand: install.sh and `volo update` run `volo doctor --fix`, which starts the workers of the older version again as they were, and leaves an agent in a turn to finish. `ci` for the rules; `hand` for a real older worker

### 14. The site

Capability N. volo.science is kept and checked with volo cloud; it renders the READMEs and `docs/` of this repository as its docs.

- `README.zh-CN.md` has every section of `README.md`, and `docs/zh-CN/` every file and section of `docs/`. `ci`

## When the journeys are walked

**A pull request** walks the journeys its change can reach, before it is handed over. The `ci` lines are the checks on the pull request. For the `live` and `hand` lines the author runs them and says so in the description: which lines, on what, with what result. A line the change can reach that was not run is written down as not run. It is not a pass.

**A release** is validated whole, in three parts:

1. *Before the tag.* Master's checks are green. If anything under `cli/`, `server/` or `protocol/` changed since the last tag, the live suite has run on master's commit: `npm run live -w cli` on a clean checkout of it records the result as the commit's `live` status, and `npm run live -w cli -- <commit>` prints it.
2. *The release's own jobs.* `package`, `verify` and `verify-macos` run every `ci` line on the packed release. Read `verify-macos` before calling the release done; nothing waits for it. After everything is out, `released` installs the version from npm and from install.sh, runs the smoke test on each, and checks the versions volo.science and volo cloud answer with.
3. *After the release, on what users get.* The walk below, on production.

### The walk after a release

Walk the release in a folder of its own, so the agents already running on the machine are left alone: install it with `npm install -g --prefix <dir> @metrue/volo@X.Y.Z`, and give it its own state and server with `VOLO_HOME=<dir>/home` and `VOLO_SERVER_PORT=<a free port>`. `volo update` replaces the CLI under every running worker, so it is walked only on a machine with none. Steps 6 and 11 need a login to volo cloud, and are walked with the machine's own CLI once it is updated.

The first walk, of v0.34.0 with Claude Code on Haiku, took about ten minutes.

1. The release's `released` job is green. (Journey 1)
2. `volo --version` says the new version. In an empty folder, `volo up 'claude --model haiku'`. The chat opens. (1, 2)
3. In the local chat, send "Say hello." Steps show, then the reply. (2)
4. Attach a small image and ask what it shows. (4)
5. `volo ls`, then `volo send <name@machine> "What folder are you in?"`. (2, 13)
6. Open https://my.volo.science on a phone. The agent is there. Send it a message, and see the same turn in the local chat. (8)
7. Start a second agent. Both show in the list; send the second one a message. Close the chat and open it again: it shows the last conversation. (3)
8. In two more folders, `volo up codex` and `volo up pi`, and `volo up cursor-agent` where it is installed. Send each a message from the chat; each replies. (2, 5)
9. `volo room add check <a> <b>`, `volo send check "Each of you: say one word."`, then Pause and Resume in the chat. `volo room rm check`. (7)
10. `volo claude` in another folder. From the chat, ask it to create a file, and answer **Allow** in the chat; type one turn in the terminal. Quit. Then `volo pi`: a message from the chat, one typed turn, quit. (6)
11. Open https://volo.science and https://volo.science/zh/. What the release changed on the page is there. (14)
12. In the app's current TestFlight build, open the same agent and send a message. (11)
13. Stop the agents. `volo rm` the ones made for the walk.

A release that changed `volo serve` also walks journey 10 behind a TLS proxy and in a container. One that changed `app/` walks journeys 11 and 12 on a new TestFlight build.

### The report

Posted on the release's pull request, or on the pull request that needed the walk:

```
Walked: v0.34.0 on macOS 15, Claude Code 2.1, volo cloud
1 Install            pass
2 The first agent    pass
3 One chat           pass
4 Files              fail: the image did not show in the reply's turn (screenshot)
6 Own session        not run: no terminal multiplexer on this machine
…
Verdict: fail
```

`pass` needs the running product to have shown it. `fail` quotes what was seen. `not run` says why. `not affected` is for a pull request only, with one line of reason. The verdict is `fail` if any line the change can reach is `fail` or `not run`.

## What we cannot check yet

These are the gaps between this list and what is checked today, in the order they hurt. Closing them is the quality plan.

1. **The chat in a browser is checked on one happy path.** `npm run chat-test -w cli` walks it in headless Chrome with stand-in agents. It does not see a reply arriving step by step, Markdown, a paste or a drop, a drag, an offline or failing agent, or the agent's own page.
2. **Production after a release is checked by a stand-in, not a real harness.** The release's `released` job installs the version from npm and from install.sh and runs the smoke test on each, with a stand-in for Claude Code. It does not open the chat on volo cloud, send through it, or run a real harness; steps 3 to 11 of the walk are still by hand.
3. **The app has never been run on an iPhone by us.** This Mac cannot run a simulator (#139); the owner's phone is the only device. Journeys 11 and 12 on iPhone are unchecked.
4. **A real notification has never been seen arriving.** The server's side is tested; Apple's delivery and the tap are not.
5. **The live suite runs when someone runs it.** It costs real model calls, so it is not in CI. `npm run live -w cli` records each run on its commit, and nothing refuses a tag whose commit has none.
6. **Paying has no repeatable check.** The webhook is tested; the checkout and the portal are walked by hand in Creem's test mode, rarely.
7. **`volo serve` is checked behind a local TLS proxy and in a local container.** A deploy in someone else's environment, such as a Kubernetes ingress with its own certificate authority, is not walked by us.
8. **Linux is walked by hand in a container, with a stand-in harness.** On 2026-12-14, v0.36.3 in fresh Debian containers: install.sh without Node stops with "volo needs Node 22 or later"; with Node 22 it installs, and `up -d`, `ls`, `ls -l`, `chat`, `doctor`, `send`, `update` and `rm` work. Not walked there: a real harness, a browser, a desktop session, and distributions other than Debian.
9. **Cursor CLI has not passed a live run.** The suite runs its turns and `volo up` like the other harnesses', but its account hit its usage limit on the first try (#174). Rooms mix Claude Code and Codex only.
