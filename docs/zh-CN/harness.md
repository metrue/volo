# harness 命令

`volo up` 在 agent 的文件夹中运行你给它的 harness 命令，每条消息运行一次。任何持有该 agent URL 或已登录聊天页的人都可以给它发消息，而终端前没有人来批准 harness 要做的事：Claude Code 改为在聊天页里问你（[权限](#permissions)）。一轮可以做什么，完全取决于这条命令允许什么：volo 本身不设置任何权限。命令由你选择，它让 agent 做的事也由你负责。

harness 命令是一个参数。第一个词指定 harness：`claude`、`codex`、`pi` 或 `cursor-agent`（`claude-code` 这样的别名和相近的拼写也可以）。其余是 harness 自身的选项，随每条消息原样传给它。用 `'…'` 或 `"…"` 把它括起来：在 `"…"` 中，你的 shell 会在 volo 看到之前展开 `$HOME` 之类的变量，在 `'…'` 中则不会，而 volo 什么都不展开。volo 自己的选项放在引号外面，前后都可以：

```sh
volo up 'claude --model opus --permission-mode acceptEdits' --name app -d
volo up --name build "codex -s workspace-write -c model_reasoning_effort=high"
```

如果不加引号，例如 `volo up claude --model opus`，`up` 会停下并打印加了引号的写法。

## `volo up` 如何处理它

和在终端里运行同一条命令不同，`volo up` 不会让 harness 一直开着：它让 agent 保持可达，每来一条消息就启动一次 harness：

1. **`up` 启动时**，volo 根据第一个词选出 harness，检查它的程序在不在你的 PATH 上，拒绝无法起作用的选项并说明原因（见下文），把命令指定的 session 作为 agent 的对话，给 agent 分配地址，然后等待。这时还没有任何 harness 在运行。harness 启动时要做的事，例如创建 worktree、连接它的 MCP server、拒绝一个它不认识的选项，都发生在第一条消息到来时。
2. **一条消息到来时**，随消息发来的文件保存在 agent 的文件夹下的 `.volo/uploads/<message id>/` 中，消息里按这个路径写明它们。harness 说它在别处工作时，例如在一个 worktree 里，volo 会在它说出来的那一刻、模型开始之前，把文件移到那里。volo 在 agent 的文件夹（`--cwd`，默认是运行 `up` 的文件夹）中启动一个 harness 进程：harness 的程序、你写的选项原样不变，加上 volo 添加的选项。消息通过标准输入传入，绝不会被当作选项，所以像 `--dangerously-skip-permissions` 这样的消息，对模型来说只是纯文本。这个进程沿用启动 `volo up` 时的环境，但去掉 `CLAUDECODE`、`CLAUDE_CODE_ENTRYPOINT` 和 `VOLO_*` 变量，而且没有终端：harness 想问你的问题，没有人能回答，只有 Claude Code 的权限提示例外，volo 会把它们带到聊天页。
3. **运行期间**，volo 读取 harness 打印的事件，把它们作为 agent 的步骤显示在聊天页、agent 的页面和终端中。同一时间只运行一条消息，其余的按先后顺序等待。
4. **进程退出时**，它最后的回答就是回复，并附上它用的模型；如果它在 agent 的文件夹之外工作，还附上它工作的地方；以错误结束、或没有回答的运行，会让这条消息失败，并给出 harness 的错误。下一条消息会启动一个新进程，通过 volo 在 `~/.volo/agents/` 中为这个 agent 保存的 session 延续同一个对话。超过 `--turn-timeout` 仍在运行的进程，会连同它启动的一切被停止，这条消息以超时失败；在 `up` 上按 Ctrl-C 也会以同样的方式停止它。

## volo 加上的参数

volo 只给每条命令加上它所需的参数，用来在没有终端时运行一条消息、延续该 agent 的唯一对话并读取回复；如果命令自己设置了其中某个选项，`up` 会拒绝它：

| Harness | volo 加上的参数 | 不要写进你的命令 |
|---|---|---|
| Claude Code | `-p --output-format stream-json --verbose`，然后是 `--session-id` 或 `--resume` | `-p`、`--print`、`--output-format`、`--input-format`、`--session-id` |
| Codex | `exec`、你的选项，然后是 `--skip-git-repo-check --json -o <file>`，从第二条消息起还有 `resume <id>` | `exec`、`e`、`--json`、`-o`、`--output-last-message`、`--skip-git-repo-check` |
| Pi | `-p --mode json --session-id` | `-p`、`--print`、`--mode` |
| Cursor CLI | `--print --output-format stream-json --trust`，然后是 `--resume` | `-p`、`--print`、`--output-format`、`--trust` |

## 延续你在别处开始的 session

在 harness 命令里指定这个 session，就像在终端里恢复它一样：

```sh
volo up 'claude --resume <id>'
volo up 'codex resume <id>'
volo up 'pi --session-id <id>'
volo up 'cursor-agent --resume <id>'
```

agent 把这个 session 作为它唯一的对话，每条消息都延续它。它在其中答复了一条消息之后，才取代 agent 原来的对话：id 给错了的话，不带它再运行 `volo up`，就回到 agent 自己的对话。自己挑选 session 的选项，例如 `--continue`，会被 `up` 拒绝，并要求你给出 id。

## 开始一个新的对话

```sh
volo up claude --new
```

agent 保留它的名字、地址和页面，下一条消息开始一个新的 session。想从头开始时用它；harness 已经没有 agent 的 session、每条消息都失败时（Claude Code 会说 "No conversation found"）也用它。之前的 session 仍留在 harness 那里，volo 只是不再延续它。

## 接入你自己打开的 session

要从聊天里联系一个 Claude Code、Pi 或 Cursor session，就通过 volo 启动它：在项目文件夹里运行 `volo claude`、`volo pi` 或 `volo cursor`，带上你平时用的选项。

已经在终端里打开的 session 运行期间无法接入。先退出它（Claude Code 里是 `/exit`，Pi 里是 `/quit`，Cursor 里按两次 Ctrl+C），再在同一个文件夹里通过 volo 重新打开：

```sh
volo pi -c                    # or: volo claude -c
```

`-c` 继续这个文件夹最近的 session，对话从你离开的地方接着进行；打开后用 `/resume` 可以选更早的 session。volo 最先打印的几行说明 session 在哪里：

```
volo: app@laptop, in the chat at https://my.volo.science/#app-laptop
```

agent 叫 `app`，以文件夹命名；用 `--name` 可以给它起自己的名字。如果地址是 `http://localhost:…`，说明这台机器没有登录 volo cloud，session 只在这台机器的聊天里：运行 `volo login` 后重新启动，就能从手机联系它。`volo ls` 显示它时，harness 后面带有 `(terminal)`。

本节其余部分是细节。

`volo up` 为每条消息运行一次 harness，终端前没有人；`volo claude`、`volo pi` 和 `volo cursor` 接入你自己操作的 session。Claude Code：

```sh
volo claude --model opus                 # the agent is named after the folder: app
volo claude --name api --model opus      # the agent and the session are both api
```

Claude Code 和没有 volo 时一样，在你的终端和文件夹里运行；这个 session 是聊天页里一个独立的 agent，和你的其他 agent 并列：

- **聊天页发来的消息作为一条新的提示进入**，等 session 空闲时才进入，在终端里显示为 `← volo:`，回答会发回去。有一轮正在运行时，它就等着；终端里开着菜单或对话框（比如 `/model` 的）时也一样：聊天页会说明原因，菜单或对话框关闭后它就进入。它的每一步照常显示在聊天页里。
- **权限提示也会显示在聊天页里**（在它自己的对话里），写明工具、它要做什么，并带有 **Allow** 和 **Deny**，等多久就显示多久。你可以在聊天页、app 或照常在终端里回答：只有登录的你能在聊天页或 app 里回答，先到的回答算数。你自己输入的一轮的提示也会显示，除非你用 `--messages-only` 启动。在我们的运行中（Claude Code 2.1.341），提示等了 70 秒后发出的 Deny 让工具没有运行，Allow 则让它运行了。
- **你输入的每一轮会复制到聊天页**，在每一轮结束时复制，标记为“在终端输入”。新的 Claude Code session 开始的地方（一次启动、`/clear`、`/resume`）会有一行分隔：在它之后的消息，进入的是一个没见过之前内容的 session。
- **在终端按 Esc 会停止消息的那一轮**，和停止你自己的一样，聊天页显示“stopped in the terminal”。
- **房间不会打扰它。** 房间会拒绝它，因为房间的轮次会输入到你正在操作的 session 里。要把它的工作带进房间，用 `volo up 'claude --resume <id>'` 继续这个 session（见[继续在别处开始的 session](#continue-a-session-you-started-elsewhere)）。
- **你退出时**，`volo claude` 以 Claude Code 的退出码结束，聊天页显示 session 已关闭。期间发来的消息会等待这个 agent 的下一个 session，最多 7 天。

agent 以文件夹命名（`~/code/app` 里是 `app`）。在那里再次启动 `volo claude` 会沿用它，`-c` 和 `--resume` 也一样；同时打开的第二个 session 叫 `app-claude`，再往后是 `app-claude-2`。`--name` 同时为 agent 和 session 命名，放在 `claude` 这个词前后都可以，`-n` 也一样。`--machine` 和 `--messages-only` 也可以放在任意一侧。`volo up` 的 agent 不会成为 `volo claude` 的 agent，反过来也一样：如果 `app` 是这样的 agent，session 会用下一个名称，而为它指定 `--name` 会被拒绝。`--turn-timeout` 不适用：一轮在你的终端里要多久就是多久。

volo 给 `claude` 加上的选项：

| | 原因 |
|---|---|
| 带 volo 的 hook 的 `--settings` | 它们告诉 volo session 何时开始、一轮何时开始和结束、运行了哪些工具。你自己的 `--settings`（文件或 JSON）会合并进来，volo 的 hook 排在你的后面：给两个时，Claude Code 只会用最后一个。 |
| 带 volo 的 channel 的 `--mcp-config` | channel 是把消息交给 session 的 MCP server，不提供任何工具。 |
| `--dangerously-load-development-channels server:volo` | volo 的 channel 不在 Claude Code 认可的 channel 列表里。每次启动时 Claude Code 都会请你确认（“I am using this for local development”）。之后 Claude Code 2.1.341 会在启动画面下方显示“server:volo · no MCP server configured with that name”：channel 仍然正常工作，agent 会上线，消息也能送达。 |

hook 立即应答，从不等待 server：在我们的测试中，按 `claude --debug` 的计时，volo 的 hook 每次调用的中位数是 18 毫秒（共 17 次调用，最慢 37 毫秒）。Claude Code 启动、channel 连上之后，agent 才接收消息；在此之前聊天页会说明原因，你的设置关掉 hook（`disableAllHooks`）时也一样。channel 停止时聊天页也会说明：在终端里用 `/mcp` → volo → Reconnect 恢复。

在你对自己的提示按下回车的同一刻发来的消息，可能在你那一轮开始之后才到达 session：你那一轮会把它带走。volo 会发现这一点，显示为一步，并在那一轮结束后再次投递这条消息，标记为可能已经做过，于是模型会说明这一点，而不是做两遍。在我们的测试中这没有发生：在 Claude Code 2.1.341 上，在按下回车提交自己提示的同一刻发出的 40 条消息（Haiku 5.5 和 Fable 5.2 各 20 条），没有一条被那一轮带走。

volo 从不阻止 `claude` 启动。带 `-p`、`--print`、`--version`、`--bg`、`--desktop`、`--cloud` 或 `claude mcp` 这样的子命令时，或者它的输入或输出不是终端时，它按你输入的原样运行 `claude`，什么也不接入。无法接入时，比如读不了的 `--settings`，或没有一个 server 应答，它会用一行说明原因，然后不带它启动 `claude`。所以你可以自己写一行，接入每一个 session；volo 什么也不安装：

```sh
alias claude='volo claude'
```

Pi：

```sh
volo pi -c                               # continues the folder's last session, as the agent app
volo pi --name api --model deepseek-v4-pro
```

Pi 照常运行，就像没有 volo 一样，这个 session 也像 Claude Code 的一样成为 agent：聊天页发来的消息在没有运行中的 run 时作为新提示进入，它的步骤显示在聊天页里；你输入的轮次会被复制，标记为“在终端里输入”；Esc 会停止一条消息的那一轮；退出时 `volo pi` 以 Pi 的退出码结束。Pi 不请求权限，所以终端前没有什么在等你。失败的一轮，比如用了 provider 没有的模型，会让它的消息以 provider 的错误失败。一条分隔线标出新的 Pi session 从哪里开始（启动、`/new`、`/resume`）；`/reload` 保留这个 session。

volo 给 `pi` 加上带 volo 扩展的 `-e`，它告诉 volo 这个 session 在做什么，并把消息交给 Pi；还加上 `--volo-socket`，是一个只有你能打开的 socket 的路径，扩展通过它找到 volo。Pi 的环境里没有 volo 的任何东西，所以 Pi 运行的工具看不到它。在我们的测试中，Pi 0.83.0 在启动后 4 到 6 秒加载了这个扩展，agent 也在那时上线。

带 `-p`、`--print`、`--mode`、`--export`、`--list-models`、`--help`、`--version` 或 `pi install` 这样的 Pi 命令时，或者它的输入或输出不是终端时，volo 按你输入的原样运行 `pi`，什么也不接入。在同一个文件夹里再次启动 `volo pi`，会沿用这个文件夹的 Pi agent。

Cursor：

```sh
volo cursor                              # the agent app, in Cursor's chat in your terminal
volo --name api cursor --mode plan
```

Cursor 照常运行，就像没有 volo 一样，这个 session 也像 Claude Code 的一样成为 agent，只有一点不同：Cursor 只接受来自外部的提示作为刚结束的那一轮的 follow-up。所以 volo 的 hook 停在每一轮的末尾，有消息来时把它交给 Cursor：

- **终端里跑过一轮之后，agent 才接收消息。** Cursor 启动后先输入第一个提示：在那之前发来的消息会等待，聊天页会说明原因。
- **终端里的那一轮结束后，消息进入**，它的步骤显示在聊天页里，它的回答是 Cursor 在最后一次工具调用之后说的话。你在一轮进行中排队的提示先于它运行。
- **你输入的轮次会被复制到聊天页**，标记为“在终端里输入”。一条分隔线标出新的 Cursor 对话从哪里开始（启动、`/new`）：下一条消息进入那个对话。
- **Esc 会停止一条消息的那一轮**，聊天页显示“stopped in the terminal”。按下 Esc 之后，Cursor 在终端里跑过一轮之前不运行任何 follow-up，所以下一条消息要等你输入一轮。
- **权限提示留在终端里**：在那里回答。
- **你退出时**（按两次 Ctrl+C），`volo cursor` 以 Cursor 的退出码结束，聊天页显示 session 已关闭。

volo 给 `cursor-agent` 加上带 volo 插件的 `--plugin-dir`：插件的 hook 告诉 volo 这个 session 在做什么，一轮末尾的那个 hook 把消息交给 Cursor。在我们的测试中（Cursor CLI 2026.12.15），只有项目的 `.cursor/hooks.json` 里也有 hook 的事件，Cursor 才运行插件的 hook。所以 volo 在那里你的条目旁边加上什么也不做的条目（`"command": "true"`，标记为 `"volo": true`），启动时说明这一点，session 结束时把它们移除，文件是 volo 创建的就连文件一起移除。

带 `-p`、`--print`、`--output-format`、`--list-models`、`--help`、`--version` 或 `cursor-agent status` 这样的 Cursor 命令时，或者它的输入或输出不是终端时，volo 按你输入的原样运行 `cursor-agent`，什么也不接入。`--name` 只属于 volo：Cursor 不给它的对话命名。

## 哪些 harness 选项可用

`up` 不拒绝的选项，都原样传下去。每条消息都是一次没有终端的全新运行，所以一个选项只要在每次运行时含义相同，就会和在终端里一样起作用：

- **设置一次运行的选项可用，每条消息都生效**：模型、effort、权限、工具和额外的文件夹，例如 `claude --model haiku --permission-mode acceptEdits --add-dir ../shared`、`codex -s workspace-write -c model_reasoning_effort=high`、`pi --thinking low --tools read,ls` 或 `cursor-agent --mode plan`。`pi --session-dir <dir>` 把 agent 的对话保存在那个文件夹里。
- **限额按每条消息计算。** `claude --max-budget-usd 2` 让每条消息最多花 $2，不管整个对话已经花了多少；超出的消息会失败，即使模型已经回答了。
- **Claude Code 保留对话开始时的 system prompt**（`--system-prompt-snapshot`，默认开启）：用另一个 `--system-prompt` 或 `--append-system-prompt` 重启 agent，对它的对话没有影响，除非你加上 `--system-prompt-snapshot off`。
- **起了名的 worktree 可用。**
  - `claude --worktree ux` 在第一条消息运行时，在仓库根目录创建 `.claude/worktrees/ux`，分支为 `worktree-ux`，之后的每条消息都在那里工作；`cursor-agent --worktree ux` 也一样，位置在 `~/.cursor/worktrees/<repository>/ux`。即使 `--cwd` 是一个子文件夹，Claude Code 也在 worktree 的根目录工作。
  - volo 跟着 harness 过去：随每条消息发来的文件都会移到 worktree 里；一条消息运行过后，`volo ls -l` 和聊天页会在 agent 的文件夹旁边，把 worktree 显示为它工作的地方。
  - Claude Code 的 worktree 从仓库 remote 的默认分支开始；没有 remote 时，从当前 commit 开始。所以它没有 `--cwd` 中任何未提交的改动；如果那里签出的是另一个分支，也没有那个分支。
  - agent 停止后，它仍然留着，并处于锁定状态：用 `git worktree remove -f -f .claude/worktrees/ux` 删除它。它的分支也会留下。
  - 在 git 仓库之外，每条消息都会失败（"Can only use --worktree in a git repository"）。

`up` 拒绝在这种方式下无法起作用的选项，并说明原因：

| 原因 | 选项 |
|---|---|
| 它们自己挑选 session，或按文件挑选：请给出 id | `claude --continue`、`-c`、`--from-pr`；`codex --last`；`pi --continue`、`-c`、`--resume`、`-r`、`--session <file>`；`cursor-agent --continue` |
| 它们不保存 session，或另开一个新的，对话无法延续 | `claude --no-session-persistence`（"No conversation found"）、`--fork-session`；`codex --ephemeral`（"no rollout found"）、`fork`；`pi --no-session`、`--fork <id>`（"Session already exists"） |
| 不带名字的 worktree 每条消息都是新的，而 Codex 的 worktree 无法延续 | 不带名字的 `claude --worktree` 和 `cursor-agent --worktree`；`codex --worktree`（"`--worktree` cannot resume an existing session"） |
| 它们用于交互式 session | `claude --bg`（"--bg and --print conflict"）、`--tmux`、`--remote-control`、`--ide`、`--teleport`；交互式 `codex` 的 `--search`、`-a`、`--ask-for-approval`、`--no-alt-screen`、`--cloud`、`--env` 和 `--no-daemon`，`codex exec` 不接受它们 |
| 它们把 session 交给 Desktop 应用或云端 | `claude --desktop`、`--cloud`、`--environment` |
| 它们运行 harness 自己的命令，而不是 session | `claude mcp`、`claude doctor` 和 Claude Code 的其他命令；`pi install` 和 Pi 的其他命令 |
| 它们打印一些内容就退出，没有消息能得到回复 | `--help`、`--version`、`pi --list-models`、`pi --export`、`cursor-agent --list-models` |
| 它设置 Codex 工作的文件夹：请交给 `volo up --cwd` | `codex -C`、`--cd` |

每个可用的选项、上面引用的每个失败，以及每种延续 session 的方式，都用 Claude Code 2.1.341、Codex（codex-cli 0.174.0）、Pi 0.83.0 和 Cursor CLI（cursor-agent 2026.12.04）跑过两条消息；其余原因来自 harness 的 `--help`。

## 权限

不加任何选项时，harness 按自身的默认设置和你为它做的设置运行，例如 `~/.claude/settings.json` 或 `~/.codex/config.toml`。在不加选项的情况下，要求它在自己的文件夹中创建一个文件：

- Claude Code（2.1.341）在聊天页里问你。在我们的运行中，在那里点 Deny 让文件没有被写入，点 Allow 则让一次 `touch` 运行了。
- Codex（codex-cli 0.174.0）拒绝了：`codex exec` 在只读沙箱中运行。
- Pi（0.83.0）写入了：Pi 会打开所有工具。
- Cursor CLI（cursor-agent 2026.12.04）写入了。

你的选项没有设置 harness 的权限时，`volo up` 会用一行说明这一点，并给出一个可以改变它的选项，例如 Codex 的 `-s workspace-write`。

Claude Code 的权限提示会来到你这里：volo 在每一轮里加上自己的提示工具（`--mcp-config` 和 `--permission-prompt-tool mcp__volo__ask`），每个提示都显示在聊天页和 app 里，带有 **Allow** 和 **Deny**，只有你能回答。它在这一轮允许运行的时间内一直等待（`--turn-timeout`），一个从未得到回答的提示永远不会运行。在我们的运行中（Claude Code 2.1.341），提示出现 20 分钟后发出的 Deny 仍然生效。你的选项里设置了 `--permission-prompt-tool` 或 `--permission-prompts` 时，由它们决定。

用 harness 自身的选项限制 agent 的几种方式：

```sh
volo up 'claude --tools=Read,Glob,Grep'          # Claude Code: read and search only
volo up 'claude --permission-mode acceptEdits'   # Claude Code: also edit files in its folder
volo up 'codex -s workspace-write'               # Codex: also write in its folder
volo up 'pi --tools read,grep,find,ls'           # Pi: read and search only
```

每个选项的作用，请查看 harness 自己的文档，并先让 agent 做一件无害的事试试。`up` 会打印 agent 运行的命令。`npm run test:live -w cli` 会带着选项，在每个已安装的 harness 上运行两轮真实对话。

## 给 agent 加上沙箱

有远程地址的 agent，可以从任何地方被要求在你的机器上做事：你的手机、向它的 URL 发请求的脚本、房间里的另一个 agent。有三个 harness 自带沙箱，在 `volo up` 下同样生效，由操作系统强制执行（macOS 上是 Seatbelt）。volo 只是把选项原样传给 harness，自己不设任何限制。Claude Code 的沙箱写在一个 settings 文件里，用完整路径指定：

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

我们在 macOS 上的测试（codex-cli 0.177.4、Claude Code 2.1.341、Pi 0.83.0、cursor-agent 2026.12.15）：给每个 agent 发四条 shell 命令，事后检查它们留下的文件：

| Harness 命令 | 读取文件夹外的文件 | 写到文件夹外 | 写到自己的文件夹 | 访问网络主机 |
|---|---|---|---|---|
| `codex -s workspace-write` | 允许 | 拒绝 | 允许 | 拒绝 |
| `codex -s read-only`，Codex 的默认值 | 允许 | 拒绝 | 拒绝 | 拒绝 |
| `codex -s workspace-write -c sandbox_workspace_write.network_access=true` | 允许 | 拒绝 | 允许 | 允许 |
| `claude --settings` 加上面的文件 | `denyRead` 中的文件夹被拒绝 | 拒绝 | 允许 | 拒绝 |
| `cursor-agent --sandbox enabled` | 允许 | 拒绝 | 允许 | 拒绝 |
| `pi` | 允许 | 允许 | 允许 | 允许 |

- **Codex 和 Cursor CLI 从不限制读取。** 网络关闭时，shell 命令能读到机密，但无法把它发出去。它还保留系统临时文件夹（`/tmp`、`$TMPDIR`）可写。
- **Claude Code 的沙箱只覆盖 shell 命令。** 它的 Read 工具遵循权限规则：加上上面的 `Read(...)` 拒绝规则后它没有读取该文件；不加这条规则时，它会先在聊天页里问你。这类规则里的完整路径以两个斜杠开头。`allowUnsandboxedCommands: false` 让被拒绝的命令不会在沙箱外重试。Claude Code 的文档用 `sandbox.network.allowedDomains` 列出它可以访问的主机；我们没有运行过它。
- **不加这个选项时，Cursor CLI** 在我们的测试中一条 shell 命令也没有运行；加上之后四条都运行了。
- **Pi 没有沙箱。**
- 沙箱不能阻止藏在文件或网页里的指令到达 agent，它限制的是 agent 之后能读、能改、能发出去的东西。

`volo up` 会说出你的选项把沙箱设成了什么，`volo ls -l`、`volo ls --json` 和聊天页会把它和 agent 一起显示：Codex 是 `workspace-write, network off`，Claude Code 是 `shell commands`，Cursor CLI 是 `enabled`。volo 在 agent 启动时从选项里读出它，并不测试沙箱；之后改动的 settings 文件要到下一次 `volo up` 才会显示。

`npm run test:live -w cli` 会运行 `codex -s workspace-write`、Claude Code 和 Cursor CLI 这三行。
