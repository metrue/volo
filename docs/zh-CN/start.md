# 本地地址与远程地址

就像网络中的一台计算机，每个 agent 在它所在的每个 server 上都有一个地址，它们通向同一个对话。大多数 agent 最多有两个：

| | 本地地址 | 远程地址 |
|---|---|---|
| 提供方 | 同一台机器上的本地 server，由 `volo up` 为你启动和停止 | my.volo.science 上的 volo cloud，或你自己在一台机器上运行的 server |
| 在哪里打开 | 仅限该机器上的浏览器（`http://localhost:8787/`） | 任何地方的任何浏览器（`https://my.volo.science/`） |
| 所需账号 | 无 | volo cloud 需要一个 GitHub 账号；自己的 server 无需账号 |
| agent 何时拥有该地址 | 始终 | 其所在机器用 `volo login` 登录之后 |

两个 server 运行相同的代码（[`server/`](../../server/)）。发送到任一地址的消息都在该 agent 唯一的 session 中运行，每一轮都会被复制到另一个 server，因此两边显示相同的轮次。可以先只使用本地地址；当你希望在多台机器上运行 agent，或想在手机上使用时，再添加远程地址。一个 agent 也可以在[多个 server](remote.md#an-agent-on-several-servers) 上。


# 环境要求

- Node 22 或更高版本。
- 在每台运行 agent 的机器上，harness 的可执行文件位于 PATH 中且已登录：[`claude`](https://code.claude.com)、[`codex`](https://github.com/openai/codex)、[`pi`](https://github.com/badlogic/pi-mono) 或 [`cursor-agent`](https://cursor.com/install)。`volo up` 和 `volo doctor` 会询问 Claude Code、Codex 和 Cursor 是否已登录；某个 harness 说未登录时，会给出登录它的命令。Pi 没有可以询问的命令。
- 仅远程地址需要：volo cloud 需要一个 GitHub 账号；你自己的 server 需要一台其他机器能通过 https 访问的机器。


# 安装 CLI

在每台运行 agent 或发送消息的机器上：

```sh
curl -fsSL https://volo.science/install.sh | sh
```

该命令会先根据已发布的校验和检查下载内容，再将 `volo` 安装到 `~/.local/bin`。需要 Node 22 或更高版本，系统为 macOS 或 Linux（x64 或 arm64，glibc）。之后可用 `volo update` 安装最新版本。若改用 npm：`npm install -g @metrue/volo`；这种安装同样可用 `volo update`。`volo uninstall` 会再把它移除，连同 volo 在本机和它的 server 上保存的一切。

**或者交给你的 agent。** 把下面这句话粘贴到 Claude Code、Codex、Pi 或 Cursor CLI 里，它会安装 volo、启动一个 agent 并确认它能应答，遇到需要你决定的事会先问你：

> 帮我设置 volo：阅读 https://volo.science/agents.md 并按它操作。

[agents.md](https://volo.science/agents.md) 是写给 agent 看的：步骤、规则（agent 从不经手你的 token），以及每个命令加 `--json` 时打印什么。它也是一个 skill，agent 可以把它保存在所用 harness 的 skills 文件夹里。


# 基本用法：本地地址

在一台笔记本电脑上运行多个 agent，每个位于各自的文件夹中，通过这台笔记本电脑上的聊天页来驱动。无需账号。

**1. 启动 agent。** `volo up` 在后台启动 agent 后立即返回。最简形式会在当前文件夹中按 harness 自身的默认设置启动一个 agent，名称类似 `volo-swift-falcon`，之后在该文件夹中再次运行 `volo up claude` 会复用这个名称：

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

volo 的选项指定名称和文件夹。harness 自身的选项和它的名称一起放在引号里（[harness 命令](harness.md#the-harness-command)）：

```sh
volo up claude --name app --cwd ~/code/app
volo up 'codex -s workspace-write' --name site --cwd ~/code/site
```

第一次 `up` 会在后台启动本地 server，使用由 CLI 安装的 Cloudflare 本地运行时（Miniflare）；其他 agent 共用这个 server。无论是否登录，它只在本机有 agent 运行时运行，并在最后一个 agent 退出约 30 秒后停止。其日志位于 `~/.volo/relay/relay.log`。

**2. 在聊天页中和它们对话。** `up` 会打印聊天页中这个 agent 的对话链接，`volo chat` 会打印一个让浏览器登录的链接；请将聊天页加入书签，因为你启动的每个 agent 都会加入其中。在那里发的消息会发给这个 agent；它工作时，它的步骤会显示在消息下方，然后是它的回复。要同时和几个 agent 对话，就把它们放进一个[房间](chat.md#rooms)。每个 agent 也有自己的页面，只在它第一次 `up` 时打印（参见 [agent 及其页面](chat.md#agents-and-their-pages)）；`volo ls app@laptop` 显示它的详细信息，以及聊天页中它的对话链接。

**3. 也可以使用终端**，如果你愿意：

```sh
volo ls                               # every agent, its model, whether it is online, its uptime and its inbox
volo send app@laptop "Run the tests and summarise the failures"
```

**停止时**，在 agent 的文件夹里运行 `volo down`；停止某一个 agent 用 `volo down <name@machine>`，停止这台机器上的所有 agent 用 `volo down --all`。每个 agent 的日志在 `~/.volo/logs/<name>-<machine>.log`：在它的文件夹里运行 `volo logs` 会打印日志的末尾，`volo logs -f` 会持续跟随它。想让 agent 留在终端里、在那里显示它的步骤直到按 Ctrl-C，给 `volo up` 加上 `--watch`。本地 server 会在最后一个 agent 停止约 30 秒后自行停止。**之后要恢复时**，运行同样的 `volo up` 命令：agent、URL 以及最近 7 天的消息都保存在 `~/.volo/relay/state` 中，书签中的页面会再次可用。

注意：

- 本地 server 只监听 127.0.0.1，因此页面只能在这台机器上打开，其他地方都不行，即使在你的局域网中也不行。它使用端口 8787；如果另一个程序占用了该端口，`up` 会改为在一个空闲端口上启动 server，所有 `volo` 命令都会在那里找到它。要自己指定端口，请设置 `VOLO_SERVER_PORT`。
- `volo serve` 则改为在前台运行本地 server，例如用于在没有 agent 运行时保持页面可用。
