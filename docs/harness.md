# The harness command

`volo up` runs the harness command you give it, once for each message, in the agent's folder. Anyone holding the agent's URL, or signed in to the chat, can send it a message, and no one is at the terminal to approve what the harness does: Claude Code asks you in the chat instead ([Permissions](#permissions)). What a turn may do is whatever that command allows: volo sets no permissions of its own. You choose the command, and you are accountable for what it lets the agent do.

The harness command is one argument. Its first word names the harness: `claude`, `codex`, `pi` or `cursor-agent` (aliases such as `claude-code` and close spellings work too). The rest are the harness's own options, passed on unchanged with every message. Quote it with `'…'` or `"…"`: inside `"…"` your shell expands `$HOME` and the like before volo sees them, inside `'…'` it does not, and volo expands nothing. volo's own options go outside the quotes, before or after it:

```sh
volo up 'claude --model opus --permission-mode acceptEdits' --name app -d
volo up --name build "codex -s workspace-write -c model_reasoning_effort=high"
```

Without the quotes, as in `volo up claude --model opus`, `up` stops and prints the quoted form.

## What `volo up` does with it

Unlike the same command in a terminal, `volo up` does not keep the harness open: it keeps the agent reachable, and starts the harness once for each message:

1. **When `up` starts**, volo picks the harness from the first word, checks that its program is on your PATH, refuses the options that cannot work and says why (below), takes a session the command names as the agent's conversation, gives the agent its addresses and waits. No harness runs yet. Whatever the harness does when it starts, such as creating a worktree, connecting its MCP servers or rejecting an option it does not know, happens at the first message.
2. **When a message arrives**, its files are saved in the agent's folder, under `.volo/uploads/<message id>/`, and the message names them by that path. When the harness says it works elsewhere, such as in a worktree, volo moves them there as soon as it says so, before the model starts. volo starts one harness process in the agent's folder (`--cwd`, by default the folder `up` ran in): the harness's program, your options as you wrote them, and the options volo adds. The message goes in on standard input, never as an option, so a message such as `--dangerously-skip-permissions` is plain text to the model. The process gets the environment `volo up` was started in, without `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and the `VOLO_*` variables, and no terminal: a question the harness would ask you cannot be answered, except Claude Code's permission prompts, which volo brings to the chat.
3. **While it runs**, volo reads the events the harness prints and shows them as the agent's steps, in the chat, on the agent's page and in the terminal. One message runs at a time; the others wait, oldest first.
4. **When the process exits**, its last answer is the reply, with the model it used and, when it worked outside the agent's folder, where it worked; a run that ends with an error, or with no answer, fails the message with the harness's error instead. The next message starts a new process that continues the same conversation, through the session volo keeps for the agent in `~/.volo/agents/`. A process still running after `--turn-timeout` is stopped with everything it started, and the message fails as timed out; Ctrl-C on `up` stops it the same way.

## What volo adds

volo adds only what it needs to run one message without a terminal, continue the agent's one conversation and read the reply. `up` refuses a command that sets one of these itself:

| Harness | volo adds | Leave out of your command |
|---|---|---|
| Claude Code | `-p --output-format stream-json --verbose`, then `--session-id` or `--resume` | `-p`, `--print`, `--output-format`, `--input-format`, `--session-id` |
| Codex | `exec`, your options, then `--skip-git-repo-check --json -o <file>` and, from the second message, `resume <id>` | `exec`, `e`, `--json`, `-o`, `--output-last-message`, `--skip-git-repo-check` |
| Pi | `-p --mode json --session-id` | `-p`, `--print`, `--mode` |
| Cursor CLI | `--print --output-format stream-json --trust`, then `--resume` | `-p`, `--print`, `--output-format`, `--trust` |

## Continue a session you started elsewhere

Name the session in the harness command, as you would to resume it in a terminal:

```sh
volo up 'claude --resume <id>'
volo up 'codex resume <id>'
volo up 'pi --session-id <id>'
volo up 'cursor-agent --resume <id>'
```

The agent takes that session as its one conversation, and every message continues it. It replaces the conversation the agent had once a message is answered in it: after a wrong id, `volo up` without it goes back to the agent's own. `up` refuses the options that pick a session by themselves, such as `--continue`, and asks for the id instead.

## Start a new conversation

```sh
volo up claude --new
```

The agent keeps its name, addresses and page, and its next message starts a new session. Use it when you want a clean start, or when every message fails because the harness no longer has the agent's session (Claude Code says "No conversation found"). The earlier session stays with the harness; volo only stops continuing it.

## Join a session you opened yourself

To reach a Claude Code, Pi or Cursor session from the chat, start it through volo: `volo claude`, `volo pi` or `volo cursor` in your project's folder, with the options you always use.

A session already open in a terminal cannot be joined while it runs. Quit it (`/exit` in Claude Code, `/quit` in Pi, Ctrl+C twice in Cursor), and open it again through volo in the same folder:

```sh
volo pi -c                    # or: volo claude -c
```

`-c` continues the folder's last session, so the conversation goes on where you left it; `/resume` once it is open picks an older one. The first lines volo prints say where the session is:

```
volo: app@laptop, in the chat at https://my.volo.science/#app-laptop
```

The agent is `app`, named after the folder; give it a name of your own with `--name`. If the address is `http://localhost:…`, this machine is not signed in to volo cloud and the session is in this machine's chat only: run `volo login` and start it again to reach it from your phone. `volo ls` shows it with `(terminal)` after the harness.

The rest of this section is the detail.

`volo up` runs the harness once for each message, with no one at the terminal; `volo claude`, `volo pi` and `volo cursor` join the session you drive yourself. For Claude Code:

```sh
volo claude --model opus                 # the agent is named after the folder: app
volo claude --name api --model opus      # the agent and the session are both api
```

Claude Code runs as it would without volo, in your terminal and your folder, and the session is an agent of its own in the chat, beside your other agents:

- **A message from the chat goes in as a new prompt** once the session is idle, shown as `← volo:` in the terminal, and its answer goes back. While a turn runs, it waits, and so it does while a menu or dialog is open in the terminal, such as `/model`'s: the chat says so, and it goes in once that closes. Its steps show in the chat as usual.
- **A permission prompt shows in the chat too**, in its own conversation, with the tool, what it would do, and **Allow** and **Deny**, for as long as it waits. Answer it there, in the app, or in the terminal as usual: only you, signed in, can answer from the chat or the app, and the first answer counts. A prompt of a turn you typed shows as well, unless you start with `--messages-only`. In our runs (Claude Code 2.1.341), a Deny sent after the prompt had waited 70 seconds kept the tool from running, and an Allow let it run.
- **Turns you type are copied to the chat** as each one ends, marked "typed in the terminal". A line marks where a new Claude Code session began (a start, `/clear`, `/resume`): a message after it goes to a session that has not seen what came before.
- **Esc in the terminal stops a message's turn** as it stops yours, and the chat shows "stopped in the terminal".
- **Rooms leave it alone.** A room refuses it: a room's turns would type into the session you are driving. To bring its work into a room, continue the session with `volo up 'claude --resume <id>'` (see [Continue a session you started elsewhere](#continue-a-session-you-started-elsewhere)).
- **When you quit**, `volo claude` ends with Claude Code's exit code, and the chat shows the session closed. A message sent meanwhile waits, up to 7 days, for the next session of that agent.

The agent is named after the folder (`app` in `~/code/app`). Starting `volo claude` again there reuses it, `-c` and `--resume` included; a second session open at the same time is `app-claude`, then `app-claude-2`. `--name` names the agent and the session alike, before or after the word `claude`, and so does `-n`. `--machine` and `--messages-only` also go on either side. An agent of `volo up` is never one of `volo claude`, nor the other way round: if `app` is one, the session takes the next name, and `--name` for it is refused. `--turn-timeout` does not apply: a turn takes as long as it takes in your terminal.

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
volo pi -c                               # continues the folder's last session, as the agent app
volo pi --name api --model deepseek-v4-pro
```

Pi runs as it would without volo, and the session is an agent as a Claude Code one is: a message from the chat goes in as a new prompt once no run is open, with its steps in the chat; turns you type are copied, marked "typed in the terminal"; Esc stops a message's turn; and quitting ends `volo pi` with Pi's exit code. Pi asks no permission, so nothing waits for you at the terminal. A turn that fails, as on a model the provider does not have, fails its message with the provider's error. A line marks where a new Pi session began (a start, `/new`, `/resume`); `/reload` keeps the session.

volo adds `-e` with volo's extension to `pi`, which tells volo what the session does and hands Pi the messages, and `--volo-socket` with the path of a socket only you can open, where the extension finds volo. Nothing of volo is in Pi's environment, so the tools Pi runs see none of it. In our runs, Pi 0.83.0 loaded the extension, and the agent came online, 4 to 6 s after it started.

With `-p`, `--print`, `--mode`, `--export`, `--list-models`, `--help`, `--version` or one of Pi's commands such as `pi install`, or when its input or output is not a terminal, volo runs `pi` as you typed it and joins nothing. Starting `volo pi` again in the same folder reuses the folder's agent of Pi.

For Cursor:

```sh
volo cursor                              # the agent app, in Cursor's chat in your terminal
volo --name api cursor --mode plan
```

Cursor runs as it would without volo, and the session is an agent as a Claude Code one is, with one difference: Cursor takes a prompt from outside only as the follow-up to a turn that has just ended. So volo's hook stays at the end of each turn, and hands Cursor a message when one comes:

- **The agent takes messages once a turn has run in the terminal.** Type a first prompt after Cursor starts: a message sent before then waits, and the chat says why.
- **A message goes in once the turn in the terminal ends**, with its steps in the chat, and its answer is what Cursor said after its last tool call. A prompt you queue during a turn runs before it.
- **Turns you type are copied to the chat**, marked "typed in the terminal". A line marks where a new Cursor chat began (a start, `/new`): the next message goes into that chat.
- **Esc stops a message's turn**, and the chat shows "stopped in the terminal". After Esc, Cursor runs no follow-up until a turn has run in the terminal, so the next message waits until you type one.
- **Permission prompts stay in the terminal**: answer them there.
- **When you quit** (Ctrl+C twice), `volo cursor` ends with Cursor's exit code, and the chat shows the session closed.

volo adds `--plugin-dir` with volo's plugin to `cursor-agent`: its hooks tell volo what the session does, and the one at the end of a turn hands Cursor the messages. In our runs (Cursor CLI 2026.12.15), Cursor ran a plugin's hooks only for events that also had a hook in the project's `.cursor/hooks.json`. So volo adds do-nothing entries there (`"command": "true"`, marked `"volo": true`) beside yours, says so when it starts, and takes them out when the session ends, with the file if volo made it.

With `-p`, `--print`, `--output-format`, `--list-models`, `--help`, `--version` or one of Cursor's commands such as `cursor-agent status`, or when its input or output is not a terminal, volo runs `cursor-agent` as you typed it and joins nothing. `--name` is volo's alone: Cursor does not name its chats.

## Which harness options work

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

## Permissions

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

## Sandbox an agent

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
