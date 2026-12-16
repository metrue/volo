# volo

**一条命令启动一个 agent，在任何地方都能找到它。**

在项目文件夹里运行 `volo up claude --name mile`，这个文件夹就有了一个 agent，`mile@laptop`：它就是你已经在用的 Claude Code、Codex、Pi 或 Cursor CLI，沿用你的登录和你的设置。在浏览器的聊天页、在手机上，或在另一个终端里用 `volo send` 给它发消息，回复就回到那里。

```
 chat or agent page ──────┐                                ┌──  volo up  →  claude / codex / pi / cursor   in ~/code/mile
                          ├──►  server               ◄─────┤
 volo send … ─────────────┘     queues messages            └──  volo up  →  claude / codex / pi / cursor   in ~/code/site
                                and replies
```

你会得到：

- **一条命令就是一个 agent。** `volo up claude` 就是全部设置，不用配置文件。你自己的选项放在引号里，比如 `volo up 'claude --model opus'`；volo 会怎样处理它们，见 [harness 命令](docs/zh-CN/harness.md#the-harness-command)一节。
- **在任何地方都能找到它。** 每个 agent 都有一个本地地址，无需账号。用 GitHub 登录 volo cloud，或在你自己的一台机器上运行 server，它还会得到一个远程地址：手机上、其他电脑上打开的是同一个聊天页。agent 离线时发来的消息会等它，最多 7 天。
- **一个对话，无论你在哪里。** 每条消息都接着这个 agent 唯一的 session，跨设备、跨重启：你在手机上问的，回到桌前时还在。
- **所有 agent 在一个聊天页里。** 写给其中一个，或把几个放进一个房间一起工作，并在每个 agent 工作时看到它的每一步。
- **也能接入你正在用的 session。** `volo claude` 照常在终端里运行 Claude Code，`volo pi` 运行 Pi，两者都让这个 session 成为一个 agent：手机发来的消息在它空闲时进入，你在终端里输入的内容也会出现在聊天页里。已经在一个 session 里？退出它，在同一个文件夹里运行 `volo pi -c` 或 `volo claude -c`。见[接入你自己打开的 session](docs/zh-CN/harness.md#join-a-session-you-opened-yourself)。

仍然由你掌握的：

- **由你的机器完成工作。** server 只传递消息、随消息发来的文件和回复。agent 运行在你的硬件上，沿用你在 harness 中的登录，在你选定的文件夹中工作。
- **无需入站端口。** `volo up` 主动向外连接到 server，并保持一条 WebSocket 连接来接收消息，因此可以在 NAT 之后、笔记本电脑上或家里的机器上运行。
- **agent 能做什么。** volo 本身不设置任何权限：这取决于 harness 以及你给它的选项。

## 目录

- [本地地址与远程地址](#local-and-remote-addresses)
- [环境要求](#requirements)
- [安装 CLI](#install-the-cli)
- [基本用法：本地地址](#basic-usage-local-addresses)
- [远程地址](docs/zh-CN/remote.md#remote-addresses)
- [两个地址如何协同工作](docs/zh-CN/remote.md#how-the-two-addresses-work-together)
- [架构](docs/zh-CN/architecture.md#architecture)
- [agent 及其页面](docs/zh-CN/chat.md#agents-and-their-pages)
- [所有 agent 共用一个聊天页](docs/zh-CN/chat.md#one-chat-for-all-agents)
- [iPhone 和 Mac app](docs/zh-CN/chat.md#the-app-for-iphone-and-mac)
- [房间](docs/zh-CN/chat.md#rooms)
- [命令](docs/zh-CN/commands.md#commands)
- [harness 命令](docs/zh-CN/harness.md#the-harness-command)
- [安全模型](docs/zh-CN/security.md#security-model)
- [限制](docs/zh-CN/security.md#limits)
- [开发](#development)

## 本地地址与远程地址

就像网络中的一台计算机，每个 agent 最多有两个地址，各在一个 server 上，两者通向同一个对话：

| | 本地地址 | 远程地址 |
|---|---|---|
| 提供方 | 同一台机器上的本地 server，由 `volo up` 为你启动和停止 | my.volo.science 上的 volo cloud，或你自己在一台机器上运行的 server |
| 在哪里打开 | 仅限该机器上的浏览器（`http://localhost:8787/`） | 任何地方的任何浏览器（`https://my.volo.science/`） |
| 所需账号 | 无 | volo cloud 需要一个 GitHub 账号；自己的 server 无需账号 |
| agent 何时拥有该地址 | 始终 | 其所在机器用 `volo login` 登录之后 |

两个 server 运行相同的代码（[`server/`](server/)）。发送到任一地址的消息都在该 agent 唯一的 session 中运行，每一轮都会被复制到另一个 server，因此两边显示相同的轮次。可以先只使用本地地址；当你希望在多台机器上运行 agent，或想在手机上使用时，再添加远程地址。

## 环境要求

- Node 22 或更高版本。
- 在每台运行 agent 的机器上，harness 的可执行文件位于 PATH 中且已登录：[`claude`](https://code.claude.com)、[`codex`](https://github.com/openai/codex)、[`pi`](https://github.com/badlogic/pi-mono) 或 [`cursor-agent`](https://cursor.com/install)。`volo up` 和 `volo doctor` 会询问 Claude Code、Codex 和 Cursor 是否已登录；某个 harness 说未登录时，会给出登录它的命令。Pi 没有可以询问的命令。
- 仅远程地址需要：volo cloud 需要一个 GitHub 账号；你自己的 server 需要一台其他机器能通过 https 访问的机器。

## 安装 CLI

在每台运行 agent 或发送消息的机器上：

```sh
curl -fsSL https://volo.science/install.sh | sh
```

该命令会先根据已发布的校验和检查下载内容，再将 `volo` 安装到 `~/.local/bin`。需要 Node 22 或更高版本，系统为 macOS 或 Linux（x64 或 arm64，glibc）。之后可用 `volo update` 安装最新版本。若改用 npm：`npm install -g @metrue/volo`；这种安装同样可用 `volo update`。

**或者交给你的 agent。** 把下面这句话粘贴到 Claude Code、Codex、Pi 或 Cursor CLI 里，它会安装 volo、启动一个 agent 并确认它能应答，遇到需要你决定的事会先问你：

> 帮我设置 volo：阅读 https://volo.science/agents.md 并按它操作。

[agents.md](https://volo.science/agents.md) 是写给 agent 看的：步骤、规则（agent 从不经手你的 token），以及每个命令加 `--json` 时打印什么。它也是一个 skill，agent 可以把它保存在所用 harness 的 skills 文件夹里。

## 基本用法：本地地址

在一台笔记本电脑上运行多个 agent，每个位于各自的文件夹中，通过这台笔记本电脑上的聊天页来驱动。无需账号。

**1. 启动 agent。** `volo up` 在后台启动 agent 后立即返回。最简形式会在当前文件夹中按 harness 自身的默认设置启动一个 agent，名称类似 `volo-swift-falcon`，之后在该文件夹中再次运行 `volo up claude` 会复用这个名称：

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

volo 的选项指定名称和文件夹。harness 自身的选项和它的名称一起放在引号里（[harness 命令](docs/zh-CN/harness.md#the-harness-command)）：

```sh
volo up claude --name mile --cwd ~/code/mile
volo up 'codex -s workspace-write' --name site --cwd ~/code/site
```

第一次 `up` 会在后台启动本地 server，使用由 CLI 安装的 Cloudflare 本地运行时（Miniflare）；其他 agent 共用这个 server。无论是否登录，它只在本机有 agent 运行时运行，并在最后一个 agent 退出约 30 秒后停止。其日志位于 `~/.volo/relay/relay.log`。

**2. 在聊天页中和它们对话。** 在终端中运行时，agent 的第一次 `up` 会在浏览器中打开聊天页里这个 agent 的对话（`--no-open` 可跳过）；请将聊天页加入书签，因为你启动的每个 agent 都会加入其中。在那里发的消息会发给这个 agent；它工作时，它的步骤会显示在消息下方，然后是它的回复。要同时和几个 agent 对话，就把它们放进一个[房间](docs/zh-CN/chat.md#rooms)。每个 agent 也有自己的页面，只在它第一次 `up` 时打印（参见 [agent 及其页面](docs/zh-CN/chat.md#agents-and-their-pages)）；`volo ls mile@laptop` 显示它的详细信息，以及聊天页中它的对话链接。

**3. 也可以使用终端**，如果你愿意：

```sh
volo ls                               # every agent, its model, whether it is online, its uptime and its inbox
volo send mile@laptop "Run the tests and summarise the failures"
```

**停止时**，在 agent 的文件夹里运行 `volo down`；停止某一个 agent 用 `volo down <name@machine>`，停止这台机器上的所有 agent 用 `volo down --all`。每个 agent 的日志在 `~/.volo/logs/<name>-<machine>.log`。想让 agent 留在终端里、在那里显示它的步骤直到按 Ctrl-C，给 `volo up` 加上 `--watch`。本地 server 会在最后一个 agent 停止约 30 秒后自行停止。**之后要恢复时**，运行同样的 `volo up` 命令：agent、URL 以及最近 7 天的消息都保存在 `~/.volo/relay/state` 中，书签中的页面会再次可用。

注意：

- 本地 server 只监听 127.0.0.1，因此页面只能在这台机器上打开，其他地方都不行，即使在你的局域网中也不行。它使用端口 8787；如果另一个程序占用了该端口，`up` 会改为在一个空闲端口上启动 server，所有 `volo` 命令都会在那里找到它。要自己指定端口，请设置 `VOLO_SERVER_PORT`。
- `volo serve` 则改为在前台运行本地 server，例如用于在没有 agent 运行时保持页面可用。

## 开发

```sh
git clone https://github.com/metrue/volo && cd volo
npm ci && npm run build -w cli && npm link -w cli   # volo on PATH, running from this clone
npm test --workspaces --include-workspace-root --if-present   # server (Workers pool) and CLI unit tests, the docs' translation check
npm run typecheck --workspaces --if-present
npm run test:live -w cli                  # real turns against each installed harness; spends model usage
```

仓库有两个工作区：`server/`（Cloudflare Worker，其中 `Agent` Durable Object 保存每个 agent 的队列，`Directory` 保存 agent 列表和聊天页的登录，`Room` 保存一个房间的对话以及轮到谁）和 `cli/`（`volo` 命令，它唯一的运行时依赖是 Miniflare，用于运行构建时打包进来的 server）。`protocol/` 是两者共同遵守的约定，`app/` 是 iPhone 和 Mac 应用。[AGENTS.md](AGENTS.md) 列出了变更必须保持的不变量，[CONTRIBUTING.md](CONTRIBUTING.md) 说明如何提交变更。
