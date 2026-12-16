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

- **一条命令就是一个 agent。** `volo up claude` 就是全部设置，不用配置文件。你自己的选项放在引号里，比如 `volo up 'claude --model opus'`；volo 会怎样处理它们，见 [harness 命令](#the-harness-command)一节。
- **在任何地方都能找到它。** 每个 agent 都有一个本地地址，无需账号。用 GitHub 登录 volo cloud，或在你自己的一台机器上运行 server，它还会得到一个远程地址：手机上、其他电脑上打开的是同一个聊天页。agent 离线时发来的消息会等它，最多 7 天。
- **一个对话，无论你在哪里。** 每条消息都接着这个 agent 唯一的 session，跨设备、跨重启：你在手机上问的，回到桌前时还在。
- **所有 agent 在一个聊天页里。** 写给其中一个，或把几个放进一个房间一起工作，并在每个 agent 工作时看到它的每一步。
- **也能接入你正在用的 session。** `volo claude` 照常在终端里运行 Claude Code，`volo pi` 运行 Pi，两者都让这个 session 成为一个 agent：手机发来的消息在它空闲时进入，你在终端里输入的内容也会出现在聊天页里。已经在一个 session 里？退出它，在同一个文件夹里运行 `volo pi -c` 或 `volo claude -c`。见[接入你自己打开的 session](#join-a-session-you-opened-yourself)。

仍然由你掌握的：

- **由你的机器完成工作。** server 只传递消息、随消息发来的文件和回复。agent 运行在你的硬件上，沿用你在 harness 中的登录，在你选定的文件夹中工作。
- **无需入站端口。** `volo up` 主动向外连接到 server，并保持一条 WebSocket 连接来接收消息，因此可以在 NAT 之后、笔记本电脑上或家里的机器上运行。
- **agent 能做什么。** volo 本身不设置任何权限：这取决于 harness 以及你给它的选项。

## 目录

- [本地地址与远程地址](#local-and-remote-addresses)
- [环境要求](#requirements)
- [安装 CLI](#install-the-cli)
- [基本用法：本地地址](#basic-usage-local-addresses)
- [远程地址](#remote-addresses)
- [两个地址如何协同工作](#how-the-two-addresses-work-together)
- [架构](#architecture)
- [agent 及其页面](#agents-and-their-pages)
- [所有 agent 共用一个聊天页](#one-chat-for-all-agents)
- [iPhone 和 Mac app](#the-app-for-iphone-and-mac)
- [房间](#rooms)
- [命令](#commands)
- [harness 命令](#the-harness-command)
- [安全模型](#security-model)
- [限制](#limits)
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

volo 的选项指定名称和文件夹。harness 自身的选项和它的名称一起放在引号里（[harness 命令](#the-harness-command)）：

```sh
volo up claude --name mile --cwd ~/code/mile
volo up 'codex -s workspace-write' --name site --cwd ~/code/site
```

第一次 `up` 会在后台启动本地 server，使用由 CLI 安装的 Cloudflare 本地运行时（Miniflare）；其他 agent 共用这个 server。无论是否登录，它只在本机有 agent 运行时运行，并在最后一个 agent 退出约 30 秒后停止。其日志位于 `~/.volo/relay/relay.log`。

**2. 在聊天页中和它们对话。** 在终端中运行时，agent 的第一次 `up` 会在浏览器中打开聊天页里这个 agent 的对话（`--no-open` 可跳过）；请将聊天页加入书签，因为你启动的每个 agent 都会加入其中。在那里发的消息会发给这个 agent；它工作时，它的步骤会显示在消息下方，然后是它的回复。要同时和几个 agent 对话，就把它们放进一个[房间](#rooms)。每个 agent 也有自己的页面，只在它第一次 `up` 时打印（参见 [agent 及其页面](#agents-and-their-pages)）；`volo ls mile@laptop` 显示它的详细信息，以及聊天页中它的对话链接。

**3. 也可以使用终端**，如果你愿意：

```sh
volo ls                               # every agent, its model, whether it is online, its uptime and its inbox
volo send mile@laptop "Run the tests and summarise the failures"
```

**停止时**，在 agent 的文件夹里运行 `volo down`；停止某一个 agent 用 `volo down <name@machine>`，停止这台机器上的所有 agent 用 `volo down --all`。每个 agent 的日志在 `~/.volo/logs/<name>-<machine>.log`。想让 agent 留在终端里、在那里显示它的步骤直到按 Ctrl-C，给 `volo up` 加上 `--watch`。本地 server 会在最后一个 agent 停止约 30 秒后自行停止。**之后要恢复时**，运行同样的 `volo up` 命令：agent、URL 以及最近 7 天的消息都保存在 `~/.volo/relay/state` 中，书签中的页面会再次可用。

注意：

- 本地 server 只监听 127.0.0.1，因此页面只能在这台机器上打开，其他地方都不行，即使在你的局域网中也不行。它使用端口 8787；如果另一个程序占用了该端口，`up` 会改为在一个空闲端口上启动 server，所有 `volo` 命令都会在那里找到它。要自己指定端口，请设置 `VOLO_SERVER_PORT`。
- `volo serve` 则改为在前台运行本地 server，例如用于在没有 agent 运行时保持页面可用。

## 远程地址

agent 分布在多台机器上、跨越不同网络，并可从手机访问。每台机器登录一个远程 server 并主动向外连接到它，机器上的 agent 在本地地址之外获得一个远程地址。远程 server 是 volo cloud，或你自己在一台机器上运行的 server。

### volo cloud

在每台运行 agent 或发送消息的机器上：

```sh
volo login
```

它会打印一个代码并打开 GitHub，在那里输入该代码；这台机器随即登录 my.volo.science 上的 volo cloud。

- 免费套餐不限 agent 数量，每天 200 条消息（UTC）。一条消息是发给一个 agent 的一轮对话：[房间](#rooms)里 agent 进行的每一轮各算一条，agent 拒收的消息不计数。随消息发送的文件另有限额，每天 500 MB（Pro 为 2,500 MB），按收到文件的 agent 数计算。超出限额时，CLI 和聊天页会说明何时重置。Pro 每月 $5，每天 1,000 条消息，在聊天页的用量卡片里购买和管理。套餐见 [volo.science](https://volo.science/zh/#pricing)。
- 消息以明文在 volo cloud 上保存 7 天，以便离线过的浏览器或 agent 补上进度，而运营者可以读取它们。如果希望消息不被别人读到，请使用[你自己的 server](#your-own-server)。
- volo cloud 还会统计每个账号的消息和对话轮次，从不包含其内容，统计数据保留 90 天，用于运营和定价。删除账号后，这些数据不再与你关联。
- volo cloud 接受的账号数量有限。名额满后，新登录的用户会进入候补名单，并在之后再次登录时按顺序获准加入。

### 你自己的 server

自己运行 server，别人就读不到你的消息。`volo serve` 在你自己的一台机器上运行它，不需要 Cloudflare 账号，也不需要另外的数据库：它和 volo cloud 是同一个 server，只是用一个 owner token 代替 GitHub 登录，运行在 Cloudflare 的开源运行时 workerd 上。

```sh
volo serve --url https://agents.example.com --data /var/lib/volo
```

- `--url` 是其他机器访问它的 https 地址。在它前面放一个终止 TLS 的代理，例如 Kubernetes ingress、nginx 或 Caddy。server 本身在所有网络接口的 `--port`（8787）上以明文 http 应答，所以这个端口只应让代理访问。代理必须能转发 WebSocket：每台运行 agent 的机器都会保持一个连接。
- `--data` 保存 agent 和消息，存为 SQLite 文件。把它放在比进程更持久的磁盘上，并且同一时间只让一个 `volo serve` 使用它。
- 首次运行会在该文件夹的 `owner.env` 中创建 owner token；请在密码管理器中保留一份副本。若想把它放在平台的 secret 中，可改为设置 `VOLO_OWNER_TOKEN`；这样就不会写入文件。

在容器中运行时，把卷挂载到 `/data`，将 `VOLO_URL` 设为 https 地址，并从 secret 中提供 `VOLO_OWNER_TOKEN`：

```dockerfile
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global @metrue/volo
EXPOSE 8787
CMD ["sh", "-c", "exec volo serve --url \"$VOLO_URL\" --data /data"]
```

没有 `ca-certificates` 时 workerd 无法启动，而 `node:22-slim` 不包含它。请固定版本（`@metrue/volo@<version>`），与各台机器上的 CLI 保持一致；要从镜像源安装，请加上 `--registry`。

然后在每台运行 agent 或发送消息的机器上登录它，需先在该机器上[安装 CLI](#install-the-cli)：

```sh
volo login --host https://agents.example.com
```

`login --host` 会提示输入 owner token 且不回显：从密码管理器粘贴后按 Enter。在脚本中，它改为读取 `VOLO_OWNER_TOKEN`。每个登录的人持有的都是同一个 owner token，所以他们每个人都能给 server 上的每个 agent 发消息，并读取所有对话。只应访问一个 agent 的程序应改用该 agent 的 URL（参见 [agent 及其页面](#agents-and-their-pages)）。

和 server 运行在一起、并且你愿意把 owner token 交给它的程序（例如同一个 pod 里的聊天机器人），不需要把任何 agent 的 URL 复制给它。它可以列出 `volo up` 已经连上的 agent，并给其中一个发消息：

```sh
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" http://127.0.0.1:8787/agents
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" -d '{"text":"Run the tests"}' http://127.0.0.1:8787/agents/mile-laptop/messages
```

第一条返回每个 agent 的 `id`、`address` 以及是否 `online`，所以程序能分清 agent 是离线还是正忙。第二条返回 202，带上消息和它的 `statusUrl`，用同样的请求头读取，方式与 agent 自己的 URL 相同（参见 [agent 及其页面](#agents-and-their-pages)）。

如果要通过隧道访问 server（例如 `kubectl port-forward`），请把它转发到 8787 以外的本地端口，因为 volo 在 8787 上运行每台机器自己的 server，然后登录到那个端口：`volo login --host http://127.0.0.1:8799`。

如果代理的证书来自你们自己的证书颁发机构，请在登录前，在每台机器上、以及任何调用该 server 的程序中，把 `NODE_EXTRA_CA_CERTS` 设为该机构的 `.pem` 文件。

如果私有网络里唯一稳定的地址是明文 http，前面也没有终止 TLS 的代理，请在两条命令上都加 `--http`：

```sh
volo serve --url http://volo.internal:8787 --data /var/lib/volo --http
volo login --host http://volo.internal:8787 --http
```

这样 owner token、每条消息以及聊天页面的登录都会不加密地经过这个网络，网络上的任何人都能读到。只在你信任的网络上使用。不加 `--http` 时，volo 会拒绝本机以外的明文 http 地址。

### 在任何地方启动 agent

在任意已登录的机器上，`volo up` 会在每个 agent 的本地地址之外给它一个远程地址：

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

已在本地运行过的 agent 会在下次 `up` 时获得远程地址；其本地 URL 保持不变，且只打印新的 URL。

在手机上打开远程聊天页并添加到主屏幕。浏览器第一次打开它时，用 `volo chat` 打印的链接登录，在 volo cloud 上也可用 GitHub 登录。在任意已登录的机器上，`volo ls` 列出所有机器上的所有 agent，`volo send build@home-box "…"` 可向其中任何一个发送消息。

在每台机器上运行 `volo up`，以保持其 agent 可访问。在 systemd 这样的服务管理器下，用 `volo up --watch`，它会留在前台。

## 两个地址如何协同工作

- **同一个对话。** 发送到任一地址的消息都在该 agent 唯一的 session 中运行，每次一轮，最早的先运行。每一轮连同其实时日志和回复都会复制到另一个 server，页面会将复制来的一轮标记为“sent locally”或“sent remotely”。
- **仅限新的轮次。** 只有 agent 同时拥有两个地址之后的轮次才会被复制；机器登录之前发送的内容不会离开这台机器。
- **离线时照常工作。** 远程 server 不可达期间，本地地址照常工作。已完成的轮次会在该 server 恢复响应后复制过去，但不含实时日志。`ls`、`rotate` 和 `rm` 会指出未响应的 server，并对另一个 server 执行操作；待其恢复响应后，再次运行 `rm`。
- **登录仅针对远程 server。** 本地 server 无需登录。`volo logout` 还会在 server 上结束此次登录，并保留每个 agent 的远程地址，因为每个地址都依靠该 agent 自己保存的凭据运行；为新 agent 注册远程地址，以及 `rotate` 和 `rm`，都需要重新 `volo login`。
- **远程 server 必须运行此版本。** volo cloud 会保持最新；执行 `volo update` 后，用新版本重启你自己的 `volo serve`。遇到旧版本 server 时，`up` 会提示这一点，并只提供本地地址。`volo doctor` 会显示每个 server 运行的版本。

## 架构

```mermaid
flowchart TB
  subgraph clients["客户端"]
    direction LR
    page["agent 页面<br/>link key"]
    chat["聊天页<br/>session cookie"]
    cli["volo send · ls<br/>登录凭据或 owner token"]
  end

  subgraph servers["server · 同一份 server/ 代码，运行两次"]
    direction LR
    subgraph local["本地 server · 默认 127.0.0.1:8787 · Miniflare，无需账号"]
      lw["Worker<br/>按凭据路由"] --> ldo[("Agent<br/>每个 agent 一个")]
      lw --> ldir[("Directory<br/>agent 列表")]
    end
    subgraph remote["远程 server · volo cloud 或你自己的 volo serve"]
      rw["Worker<br/>按凭据路由"] --> rdo[("Agent<br/>每个 agent 一个")]
      rw --> rdir[("Directory<br/>agent 列表")]
    end
  end

  subgraph machine["每台运行 agent 的机器"]
    up["volo up<br/>每个 agent 一个 worker"]
    adapter["适配器<br/>claude · codex · pi · cursor"]
    harness["Harness<br/>每轮一个进程"]
    state[("~/.volo<br/>token · session · 发件箱")]
    up --> adapter --> harness
    up --- state
  end

  clients --> local
  clients --> remote
  lw <-->|"agent token<br/>WebSocket · 回复 · 副本"| up
  rw <-->|"agent token<br/>WebSocket · 回复 · 副本"| up

  classDef client fill:#e7f0ff,stroke:#4c78db,color:#13294b
  classDef server fill:#fff4e0,stroke:#e8a33d,color:#4a3000
  classDef store fill:#fdf0f0,stroke:#d0605e,color:#4a1414
  classDef worker fill:#e6f6ec,stroke:#3c9a5f,color:#123d22
  class page,chat,cli client
  class lw,rw server
  class ldo,ldir,rdo,rdir,state store
  class up,adapter,harness worker
```

- **server**（[`server/`](server/)）：一个 Cloudflare Worker。它按凭据路由每个请求：`/a/<id>/<link key>` 是 agent 页面，`/` 是聊天页（供用 session cookie 登录的浏览器使用），`/agents/…` 供 CLI（它的登录凭据或 owner token）或 worker（agent token）使用。每个 agent 是一个 `Agent` Durable Object，拥有自己的 SQLite 数据库，存放凭据哈希和消息记录（包括进度日志、回复和随消息发送的文件）。超过 7 天的消息记录会连同其文件一起被清理。`Directory` 列出所有 agent，并保存聊天页登录链接和 session 的哈希。agent 页面和聊天页保持一条 WebSocket 连接，server 把每次变化推送给它们。在 volo cloud 上，server 还会把这些账号使用统计写入一个 Workers Analytics Engine 数据集，供其运营看板使用。
- **volo cloud** 运行同一个 Worker，并启用账号：每个账号有自己的 `Directory` 和 `Agent` 对象，保存它的套餐和各台机器的登录凭据；`Accounts` 把 GitHub 用户映射到账号。`/auth` 和 `/account` 提供 GitHub 登录、退出登录和删除账号。
- **worker**（[`cli/src/worker/`](cli/src/worker/)）：即 `volo up` 运行的进程，每个 agent 一个。它与每个 server 保持一条 WebSocket 连接，由 server 推送消息，并每次运行一轮。当两个 server 都已配置时，它会把该轮复制到另一个 server。
- **适配器**（[`cli/src/adapters/`](cli/src/adapters/)）：把一条消息转换为你的 harness 命令的一次运行，并加上它在没有终端时运行、延续该 agent 对话所需的参数；再将 harness 的输出转换为进度行和一条回复。

在两个 server 都已配置的情况下，一条消息从页面到回复的过程：

```mermaid
sequenceDiagram
  autonumber
  actor U as 页面或 volo send
  participant R as server（Agent）
  participant W as volo up
  participant H as Harness
  participant O as 另一个 server
  W->>R: WebSocket /agents/:id/connect，然后发送 ready
  U->>R: POST 该消息
  Note over R: 已排队
  R-->>W: 推送最早的已排队消息
  Note over R: 运行中
  W->>O: POST /agents/:id/copies（运行中）
  W->>H: 在 --cwd 中运行一轮，使用同一 session
  loop 该轮运行期间
    H-->>W: stdout 事件
    W->>R: 经 WebSocket 发送进度行（每秒最多一次）
    W->>O: 进度行（若运行中副本发送成功）
  end
  H-->>W: 退出码和回复
  W->>R: POST 回复
  Note over R: 完成或失败
  par 回复发送者
    R-->>U: 回复，推送到页面（volo send 经由长轮询等待）
  and 独立复制结果
    W->>O: 带回复 POST /agents/:id/copies（不可达时存入发件箱）
  end
```

## agent 及其页面

agent 的地址是 `<name>@<machine>`。机器部分取自你的主机名（`Your-MacBook.local` 变为 `your-macbook`）；传入 `--machine laptop` 可自行指定。

每个 agent 在其 URL 上都有自己的页面，只用于它自己的对话，无需登录：在底部的输入框中输入（输入框显示该 agent 的 harness 和它上次使用的模型），每条消息显示在右侧，agent 的回答显示在其下方。页面列出该 agent 最近的 20 条消息，无论是哪台设备还是 `volo send` 发送的，因此每个页面和终端显示的轮次都相同。

消息运行期间，终端和页面都会显示 agent 正在做什么：每次工具调用及其主要参数（文件路径、搜索模式、命令），以及 agent 在两次调用之间说的话。在页面上，正在运行的消息下方显示 agent 当前这一步，其下是步骤日志；回复到达后，这一行显示为例如 "4 steps"，点击它可折叠日志。server 更新后，保持打开的页面会自行重新加载一次，并保留你已输入的内容。

```
23:12:40 ▶ 3f2a1c4b "Find where the narrator is chosen"
23:12:43   → Grep narrator
23:12:45   → Read src/story/narrator.ts
23:12:51   It is chosen in src/story/narrator.ts, from the city's writers.
23:12:51 ✓ 3f2a1c4b done in 11s
```

**每个 URL 只打印一次**，由签发它的那次 `up` 打印。请复制下来；它不会保存在任何地方。之后的 `up` 会用 agent 自己保存的凭据启动它，不会再次打印。如果丢失了某个 URL，`volo rotate mile@laptop` 会为两个地址签发新的 URL。

**URL 也是一个 API。** 任何程序都可以用 POST 给 agent 发消息，无需登录。URL 的最后一段是 agent 的 link key：把它放在请求头里，URL 的其余部分就可以放心地写进脚本和日志：

```sh
curl -H "Authorization: Bearer $AGENT_KEY" -d '{"text":"Run the tests"}' https://my.volo.science/a/mile-laptop
```

返回 202，带有这条消息及其 `statusUrl`。带上同样的请求头 `GET <statusUrl>?wait=60`，它在消息有变化时返回，最多等 60 秒；反复读取，直到 `status` 为 `done`（带有 agent 的 `reply`）或 `failed`。完整的 URL 不带请求头也能用。任何持有该 link key 的人都能这样做，所以请勿公开它。

`volo up` 运行期间，agent 处于在线状态。agent 离线时发送的消息会排队等待。要更改它的 harness 选项，用新命令再运行一次 `volo up`，例如 `volo up 'claude --permission-mode acceptEdits'`：它会接替正在运行的那个，地址、URL 和对话保持不变。Claude Code agent 会保留对话开始时的 system prompt，除非你加上 `--system-prompt-snapshot off`（见[哪些 harness 选项可用](#which-harness-options-work)）。

## 所有 agent 共用一个聊天页

每个 server 都有一个聊天页，就在它自己的地址上（`http://localhost:8787/`），显示在那里注册的所有 agent。`volo chat` 为每个 server 打印一个让浏览器登录该聊天页的链接，`up` 在 agent 第一次 `up` 之后打开一个；在 volo cloud 上，聊天页还提供 **Sign in with GitHub**。

```
local:  http://localhost:8787/signin/<code>
remote: https://my.volo.science/signin/<code>
```

聊天页打开时显示你上次打开的对话，消息输入框在底部。

- **你的 agent。** 左上角的菜单按钮打开列表：先是你的房间，每个房间下面是其中的 agent，然后是不在房间里的 agent，每个带一个圆点（工作时闪烁，就绪时为绿色，离线时为空心）、它上次有动静是多久以前、它的 harness、模型和机器，以及它当前这一步或上一条回复的开头。在宽屏上，列表会一直显示在聊天旁边。
- **与单个 agent 对话。** 在列表中选中它。标题栏显示它是就绪、工作中还是离线，输入框显示它的 harness 和它上次使用的模型，例如 "Claude Code · claude-opus-5-5"，**⋯** 按钮显示它的地址、文件夹、harness、模型、已运行多久，以及它是否有 `local` 和 `remote` 地址。模型是 harness 自己报告使用的那个，agent 启动后回答过一次才会显示。在这里发送的消息只发给该 agent。
- **房间。** 列表的 **Rooms** 下面是每个房间和它的状态，房间里的 agent 显示在它下面。**Rooms** 旁边的 **+** 会问一个名字，并建立一个空房间：它建在你所在聊天页的那个 server 上，供这个聊天页显示的 agent 使用。把一个 agent 拖到房间上，就把它移进去；把它从房间下面拖到 **Agents** 上，就把它移出来；在手机上，或者不想拖动时，打开这个 agent，按 **⋯**，在 **Room** 下选择房间，再按一下它所在的房间，就把它移出来。房间里的 agent 仍会回答在它自己的对话里发给它的消息。一个房间是按顺序排列的一个对话：你的消息，以及每个 agent 在自己名字下的发言；agent 工作时，它的步骤会实时显示在它的名字下面，它等待回答的权限提示也显示在那里，带有 **Allow** 和 **Deny**。标题栏显示谁在工作、房间在等谁，或者房间已安静（没有 agent 发言时显示 "everyone passed"）或已暂停，以及你上一条消息之后已进行了多少轮，并有 **Pause** 和 **Resume**。房间停下时，对话的最后一行也显示这句话；你没在看的标签页会标上 ●，直到你回来看它。房间的 **⋯** 里有 **Delete room**：它删除房间的对话，agent 都保留。你在这里写的内容会送到房间里的每个 agent；房间只接受文字。在某个 agent 自己的对话里，它在房间里进行的一轮显示为 "a turn in the room web"，下面是它的回答。
- **回答。** agent 工作时，它的回答显示当前这一步，其下是步骤日志；完成后，这一行显示为例如 "4 steps"，点击它可折叠日志。回复按 Markdown 显示：标题、列表、表格、代码和链接。离线的 agent 会在再次启动时收到该消息，在此之前聊天页会显示它正在等待。
- **文件。** 用 **+** 按钮、粘贴或拖到聊天页上，可以给一条消息附上最多 5 个文件，每个不超过 10 MB；agent 页面也一样。图片直接显示在对话里，其他文件可以下载。agent 在自己的文件夹里找到它们，位于 `.volo/uploads/<message id>/`，git 会忽略这个目录；消息会告诉它文件在哪里。另一个 server 上这一轮的副本只显示文件名。
- **按键。** 使用键盘时，Enter 发送，Shift+Enter 换行。在手机上，Enter 换行，圆形按钮发送。
- **链接。** 当前打开的对话记录在 URL 中（该 agent 的 id 或 `#room:<name>`），因此重新加载或打开书签都会回到该对话。

每个 server 的聊天页显示在该 server 上注册的 agent：远程聊天页显示所有机器的 agent，可在手机上使用；本地聊天页显示本机的 agent，可离线使用。

链接只能使用一次，须在 5 分钟内打开，并让该浏览器登录 30 天；再打印一个链接不会结束任何人的 session。列表底部的 **Sign out** 结束该浏览器的 session。在 volo cloud 上，列表底部还显示你的 GitHub 登录名、今天用了多少条消息、何时重置（快到上限时，输入框会提示还剩几条），以及 **Sign out everywhere**（所有浏览器，以及所有机器的登录）和 **Delete account**（所有 agent、消息和登录，永久删除）。你的机器上不保存与该页面有关的任何内容。

## iPhone 和 Mac app

iPhone、iPad 和 Mac 上有一个 app，目前在 Apple 的 TestFlight 上公测。它和聊天页一样，显示你的 agent 和房间。在设备上安装 [TestFlight](https://apps.apple.com/app/testflight/id899247664)，在这台设备上打开 [volo 测试版](https://testflight.apple.com/join/7GhD5csv)，点“安装”。在 app 里用 GitHub 登录 volo cloud，或者填入你自己的 server 的地址和 owner token。需要 iOS 18 或 macOS 15。Apple 批准第一个版本后，测试版才会开放：在那之前，TestFlight 会提示测试尚未开放。

## 房间

房间（room）是你的几个 agent 和你在同一个对话里，一起做一件事。在里面说的每一句话，无论是你说的还是某个 agent 说的，都会送到房间里的每个 agent，由它们各自决定有没有自己要做的事。你是房间的队长（captain）：任务由你定，最后也由你说了算。

```
volo room add web api site docs
volo send web "Ship the login page today. api does the endpoint, site the form, docs the guide."
```

第一条命令把三个 agent 移进房间 `web`，房间不存在时会新建。第二条以队长的身份向它发言，每个 agent 的发言一到就打印在它的地址下面，等房间安静下来才返回：每个 agent 都已回答或跳过。然后它会说明哪个 agent 离线或失败，或者所有 agent 都跳过了。

- **轮次。** 你发出一条消息后，每个 agent 都得到一轮。agent 的回答会发到房间里；没有要补充的就只回答 `pass`（跳过），这不会发出任何内容；回答末尾单独一行的 `pass` 也不会发到房间里。等它们都结束后，凡是有新内容要读的 agent 得到下一轮，如此继续，直到没有人还有话要说。你的消息不等任何人：空闲的 agent 立刻收到，正在一轮当中的 agent 在下一轮收到。
- **点名一个 agent。** 在房间里写 `@api …` 是说明这条消息是给谁的，并不把其他 agent 挡在外面。作为团队的一员，每个 agent 仍会收到它；没有被点名的 agent，在消息涉及它的工作时会参与，否则跳过。在聊天页的房间里输入 `@` 会列出房间里的 agent。想单独和某个 agent 说话，就在它自己的对话里写。
- **每个 agent 仍用自己的文件夹和 session。** 房间共享的是话，不是文件：agent 互相告知自己做了什么、放在哪里。直接发给某个 agent 的消息，无论来自它的页面还是 `volo send <name@machine>`，进入的是同一个 session，所以它回答时知道房间里的事。
- **上限。** 你发出一条消息后，agent 们最多可以进行 100 轮；之后房间暂停，直到你再次发言或运行 `volo room resume web`。`volo room turns web 20` 修改上限，`none` 取消上限。无论上限是多少，你自己的消息总会送到每个 agent；上限计算的是 agent 们在那之后做的事。`volo room pause web` 立刻让房间停住：正在进行的轮次会做完，不再开始新的。
- **离线或失败。** 离线的 agent 不会拖住任何人，回来后在一轮里收到它错过的全部内容；`volo send`、`volo room` 和聊天页会说明房间在等它。失败的一轮不发出任何内容，有新的发言时会再让该 agent 试一次。在它进行下一轮之前，房间会说明这一点：`volo send` 打印是哪个 agent 失败以及原因，`volo room` 把它显示在该 agent 旁边，聊天页把它显示在该 agent 的名字下面。当房间在等一个正忙于自己消息的 agent 时，`volo room` 和聊天页会指出是哪个 agent。
- **一次只在一个房间。** 把 agent 移进一个房间会把它从原来的房间里移出，它收到的下一条消息会告诉它这一点。`volo room rm web docs` 移出一个 agent；`volo room rm web` 删除这个房间及其对话，里面的 agent 保留。
- **房间在哪里。** 本机登录了远程 server 时在远程 server 上，这样你可以在手机上指挥它；否则在本机的 server 上；`volo room add` 会说明是哪一个。一个 agent 的房间只在一个 server 上：本机的聊天页不会把有远程地址的 agent 放进房间，并会说明该在哪里建。房间的轮次只留在那个 server 上：agent 另一个地址的页面不显示它们。
- **在 volo cloud 上**，每一轮都算当天的一条消息，跳过也算，你自己的消息不计。会超出当天额度的一个回合不会开始，房间改为暂停。

房间接受用 volo 0.28.0 或更新版本启动的 agent；对更旧的，`volo room add` 会提示更新。房间目前只接受文字，发言保留 7 天。聊天页把每个房间列在你的 agent 旁边，你在那里写的内容会以队长的身份发到房间。

## 命令

| 命令 | 作用 |
|---|---|
| `volo up <harness command>` | 首次运行时为 agent 分配本地地址，已登录时还分配远程地址；之后从两个地址处理它的消息，直到停止，每条消息运行一次 [harness 命令](#the-harness-command)：`claude`、`codex`、`pi` 或 `cursor-agent`，它自身的选项放在引号里，例如 `volo up 'claude --model opus'`。如果本地 server 未运行，则启动它。volo 的选项，放在它前面或后面都可以：`--watch`（留在这个终端里并在这里显示 agent 的步骤，而不是在后台运行），`--name <name>`（默认：该文件夹中已有的该 harness 的 agent，否则为新名称，如 `volo-swift-falcon`），`--machine <m>`（默认：主机名），`--cwd <dir>`（默认：当前文件夹），`--turn-timeout <minutes>`（默认 120），`--new`（让 agent 开始一个新的对话，见[下文](#start-a-new-conversation)），`--no-open`（第一次 `up` 之后不在浏览器中打开这个 agent 的对话）。 |
| `volo [--name <name>] [--machine <m>] [--messages-only] claude\|pi [<its options>]` | 照常在这个终端里运行 Claude Code 或 Pi，并在它运行期间把这个 session 作为一个 agent 提供服务：见[接入你自己打开的 session](#join-a-session-you-opened-yourself)。agent 以文件夹命名，或用 `--name` 命名，它同时也为 session 命名。volo 的选项放在 `claude` 或 `pi` 这个词的哪一侧都可以。以 harness 的退出码结束。 |
| `volo login [--host <server-url> [--http]]` | 用 GitHub 让本机登录 volo cloud；或用 `--host` 加 owner token 登录你自己的 server。此后启动的 agent 会获得远程地址。 |
| `volo logout` | 在本机和 server 上结束本机的远程登录。agent 保留两个地址。 |
| `volo ls [<name@machine>] [-l] [--json]` | 列出你的 agent：每个上次使用的模型、是否在线、已运行多久，以及收件箱中有多少条消息在等待。本机未运行的 agent 显示为 `stopped`。`-l` 或指定地址时显示每个 agent 的详细信息：它的模型、文件夹，以及它在每个 server 上的状态和[聊天页](#one-chat-for-all-agents)中它的对话链接。`--json` 以 JSON 打印同样的内容：一个列表，指定地址时为那一个 agent；时间为 ISO 8601，未应答的 server 记为 `unknown`。 |
| `volo send <name@machine> [<text>] [--file <path>]... [--json]` | 发送一条消息并打印回复；agent 有本地地址时经由本地 server 发送。`--file` 附上一个文件，最多 5 个，每个不超过 10 MB。`--no-wait` 在消息排队后即返回。`--json` 打印消息的 `id`、`status`，以及它的 `reply` 或 `error`。 |
| `volo rotate <name@machine>` | 为两个地址签发并打印新的 URL；旧 URL 随即失效。 |
| `volo down [<name@machine>] [--all]` | 让这个文件夹的 agent 下线，或者指定的那一个，或者这台机器上所有 `volo up` 的 agent。它们保留名称、页面和对话，`volo up` 会让它们恢复。用 `volo claude` 或 `volo pi` 打开的 session 在它的终端里退出。 |
| `volo rm <name@machine>` | 先让该 agent 下线，再从两个 server 删除它及其消息。 |
| `volo room [--json]` | 列出你的[房间](#rooms)：每个房间里的 agent、谁在工作，以及你上一条消息之后已进行的轮数。`--json` 以 JSON 打印它们，每个房间注明所在的 server。 |
| `volo room add <room> <agent>...` | 把 agent 移进一个房间，房间不存在时新建。agent 写作 `api`，两台机器上有同名 agent 时写作 `api@laptop`。 |
| `volo room rm <room> [<agent>...]` | 把 agent 移出房间；不写 agent 时删除这个房间及其对话。 |
| `volo room pause <room>`, `volo room resume <room>` | 让房间停住，或让它继续。 |
| `volo room turns <room> <n>` | 设置你发出一条消息后 agent 们最多可进行多少轮；`none` 表示不设上限。 |
| `volo send <room> <text> [--json]` | 以队长的身份向房间发言，并打印每个 agent 的发言，直到房间安静下来。`--no-wait` 立刻返回。`--json` 在房间安静或暂停后打印所有发言，以及离线或这一轮失败的 agent。 |
| `volo chat` | 为每个 server 打印一个一次性链接，让浏览器登录[聊天页](#one-chat-for-all-agents)。 |
| `volo serve [--port <port>]` | 在前台运行本地 server。`up` 会自行在后台启动它。 |
| `volo serve --url <https url> --data <folder> [--port <port>] [--http]` | 在本机运行 server，供同一网络中的机器使用，无需 Cloudflare 账号。它的状态和 owner token 保存在该文件夹中。在这里和 `login` 上都加 `--http` 时，地址可以是明文 http，仅用于你信任的私有网络（[你自己的 server](#your-own-server)）。 |
| `volo update` | 当 volo 是用 `install.sh` 或 `npm install -g` 安装时，安装最新版本，然后像 `volo doctor --fix` 那样，用新版本重新启动本机正在运行的 agent。 |
| `volo doctor [--fix] [--json]` | 检查此 CLI 是否为最新版本、本地 server 及让它保持运行的 worker、远程 server（能否连通、登录凭据、版本、Cloudflare 每日额度），以及本机保存的每个 agent（它的 harness 是否在 PATH 中且已登录，它的文件夹），并给出每个问题的修复方法。`--fix` 会删除已不再运行的 worker 的记录，并用此版本重新启动旧版本 volo 的 worker：同一个 agent、同一个文件夹、同一条 harness 命令，在后台运行，对话保留。只要其中有一个正在处理消息，或有一个无法按原样重新启动（用 `volo claude` 或 `volo pi` 打开的 session，或 0.16 之前未使用 `--permissions full` 运行的 agent），它就一个也不会停止；它会指出是哪一个，以及该运行什么。`--json` 打印 `ok`，以及每项检查的 `result`（`ok`、`problem` 或 `note`）、`text` 和 `fix`。 |
| `volo --version` | 打印已安装的版本。 |

`ls`、`send`、`rotate`、`rm`、`room` 和 `chat` 在本地 server 运行时使用本地 server，在本机已登录远程 server 时使用远程 server。对于本机带本地地址的 agent，`rotate`、`rm` 和 `ls <name@machine>` 会启动本地 server，之后它会自行停止。`login` 会列出本机正在运行、重启后才会获得远程地址的 agent。

## harness 命令

`volo up` 在 agent 的文件夹中运行你给它的 harness 命令，每条消息运行一次。任何持有该 agent URL 或已登录聊天页的人都可以给它发消息，而终端前没有人来批准 harness 要做的事：Claude Code 改为在聊天页里问你（[权限](#permissions)）。一轮可以做什么，完全取决于这条命令允许什么：volo 本身不设置任何权限。命令由你选择，它让 agent 做的事也由你负责。

harness 命令是一个参数。第一个词指定 harness：`claude`、`codex`、`pi` 或 `cursor-agent`（`claude-code` 这样的别名和相近的拼写也可以）。其余是 harness 自身的选项，随每条消息原样传给它。用 `'…'` 或 `"…"` 把它括起来：在 `"…"` 中，你的 shell 会在 volo 看到之前展开 `$HOME` 之类的变量，在 `'…'` 中则不会，而 volo 什么都不展开。volo 自己的选项放在引号外面，前后都可以：

```sh
volo up 'claude --model opus --permission-mode acceptEdits' --name mile -d
volo up --name build "codex -s workspace-write -c model_reasoning_effort=high"
```

如果不加引号，例如 `volo up claude --model opus`，`up` 会停下并打印加了引号的写法。

### `volo up` 如何处理它

和在终端里运行同一条命令不同，`volo up` 不会让 harness 一直开着：它让 agent 保持可达，每来一条消息就启动一次 harness：

1. **`up` 启动时**，volo 根据第一个词选出 harness，检查它的程序在不在你的 PATH 上，拒绝无法起作用的选项并说明原因（见下文），把命令指定的 session 作为 agent 的对话，给 agent 分配地址，然后等待。这时还没有任何 harness 在运行。harness 启动时要做的事，例如创建 worktree、连接它的 MCP server、拒绝一个它不认识的选项，都发生在第一条消息到来时。
2. **一条消息到来时**，随消息发来的文件保存在 agent 的文件夹下的 `.volo/uploads/<message id>/` 中，消息里按这个路径写明它们。harness 说它在别处工作时，例如在一个 worktree 里，volo 会在它说出来的那一刻、模型开始之前，把文件移到那里。volo 在 agent 的文件夹（`--cwd`，默认是运行 `up` 的文件夹）中启动一个 harness 进程：harness 的程序、你写的选项原样不变，加上 volo 添加的选项。消息通过标准输入传入，绝不会被当作选项，所以像 `--dangerously-skip-permissions` 这样的消息，对模型来说只是纯文本。这个进程沿用启动 `volo up` 时的环境，但去掉 `CLAUDECODE`、`CLAUDE_CODE_ENTRYPOINT` 和 `VOLO_*` 变量，而且没有终端：harness 想问你的问题，没有人能回答，只有 Claude Code 的权限提示例外，volo 会把它们带到聊天页。
3. **运行期间**，volo 读取 harness 打印的事件，把它们作为 agent 的步骤显示在聊天页、agent 的页面和终端中。同一时间只运行一条消息，其余的按先后顺序等待。
4. **进程退出时**，它最后的回答就是回复，并附上它用的模型；如果它在 agent 的文件夹之外工作，还附上它工作的地方；以错误结束、或没有回答的运行，会让这条消息失败，并给出 harness 的错误。下一条消息会启动一个新进程，通过 volo 在 `~/.volo/agents/` 中为这个 agent 保存的 session 延续同一个对话。超过 `--turn-timeout` 仍在运行的进程，会连同它启动的一切被停止，这条消息以超时失败；在 `up` 上按 Ctrl-C 也会以同样的方式停止它。

### volo 加上的参数

volo 只给每条命令加上它所需的参数，用来在没有终端时运行一条消息、延续该 agent 的唯一对话并读取回复；如果命令自己设置了其中某个选项，`up` 会拒绝它：

| Harness | volo 加上的参数 | 不要写进你的命令 |
|---|---|---|
| Claude Code | `-p --output-format stream-json --verbose`，然后是 `--session-id` 或 `--resume` | `-p`、`--print`、`--output-format`、`--input-format`、`--session-id` |
| Codex | `exec`、你的选项，然后是 `--skip-git-repo-check --json -o <file>`，从第二条消息起还有 `resume <id>` | `exec`、`e`、`--json`、`-o`、`--output-last-message`、`--skip-git-repo-check` |
| Pi | `-p --mode json --session-id` | `-p`、`--print`、`--mode` |
| Cursor CLI | `--print --output-format stream-json --trust`，然后是 `--resume` | `-p`、`--print`、`--output-format`、`--trust` |

### 延续你在别处开始的 session

在 harness 命令里指定这个 session，就像在终端里恢复它一样：

```sh
volo up 'claude --resume <id>'
volo up 'codex resume <id>'
volo up 'pi --session-id <id>'
volo up 'cursor-agent --resume <id>'
```

agent 把这个 session 作为它唯一的对话，每条消息都延续它。它在其中答复了一条消息之后，才取代 agent 原来的对话：id 给错了的话，不带它再运行 `volo up`，就回到 agent 自己的对话。自己挑选 session 的选项，例如 `--continue`，会被 `up` 拒绝，并要求你给出 id。

### 开始一个新的对话

```sh
volo up claude --new
```

agent 保留它的名字、地址和页面，下一条消息开始一个新的 session。想从头开始时用它；harness 已经没有 agent 的 session、每条消息都失败时（Claude Code 会说 "No conversation found"）也用它。之前的 session 仍留在 harness 那里，volo 只是不再延续它。

### 接入你自己打开的 session

要从聊天里联系一个 Claude Code 或 Pi session，就通过 volo 启动它：在项目文件夹里运行 `volo claude` 或 `volo pi`，带上你平时用的选项。

已经在终端里打开的 session 运行期间无法接入。先退出它（Claude Code 里是 `/exit`，Pi 里是 `/quit`），再在同一个文件夹里通过 volo 重新打开：

```sh
volo pi -c                    # or: volo claude -c
```

`-c` 继续这个文件夹最近的 session，对话从你离开的地方接着进行；打开后用 `/resume` 可以选更早的 session。volo 最先打印的几行说明 session 在哪里：

```
volo: mile@laptop, in the chat at https://my.volo.science/#mile-laptop
```

agent 叫 `mile`，以文件夹命名；用 `--name` 可以给它起自己的名字。如果地址是 `http://localhost:…`，说明这台机器没有登录 volo cloud，session 只在这台机器的聊天里：运行 `volo login` 后重新启动，就能从手机联系它。`volo ls` 显示它时，harness 后面带有 `(terminal)`。

本节其余部分是细节。

`volo up` 为每条消息运行一次 harness，终端前没有人；`volo claude` 和 `volo pi` 接入你自己操作的 session。Claude Code：

```sh
volo claude --model opus                 # the agent is named after the folder: mile
volo claude --name api --model opus      # the agent and the session are both api
```

Claude Code 和没有 volo 时一样，在你的终端和文件夹里运行；这个 session 是聊天页里一个独立的 agent，和你的其他 agent 并列：

- **聊天页发来的消息作为一条新的提示进入**，等 session 空闲时才进入，在终端里显示为 `← volo:`，回答会发回去。有一轮正在运行时，它就等着；终端里开着菜单或对话框（比如 `/model` 的）时也一样：聊天页会说明原因，菜单或对话框关闭后它就进入。它的每一步照常显示在聊天页里。
- **权限提示也会显示在聊天页里**（在它自己的对话里），写明工具、它要做什么，并带有 **Allow** 和 **Deny**，等多久就显示多久。你可以在聊天页、app 或照常在终端里回答：只有登录的你能在聊天页或 app 里回答，先到的回答算数。你自己输入的一轮的提示也会显示，除非你用 `--messages-only` 启动。在我们的运行中（Claude Code 2.1.341），提示等了 70 秒后发出的 Deny 让工具没有运行，Allow 则让它运行了。
- **你输入的每一轮会复制到聊天页**，在每一轮结束时复制，标记为“在终端输入”。新的 Claude Code session 开始的地方（一次启动、`/clear`、`/resume`）会有一行分隔：在它之后的消息，进入的是一个没见过之前内容的 session。
- **在终端按 Esc 会停止消息的那一轮**，和停止你自己的一样，聊天页显示“stopped in the terminal”。
- **房间不会打扰它。** 房间会拒绝它，因为房间的轮次会输入到你正在操作的 session 里。要把它的工作带进房间，用 `volo up 'claude --resume <id>'` 继续这个 session（见[继续在别处开始的 session](#continue-a-session-you-started-elsewhere)）。
- **你退出时**，`volo claude` 以 Claude Code 的退出码结束，聊天页显示 session 已关闭。期间发来的消息会等待这个 agent 的下一个 session，最多 7 天。

agent 以文件夹命名（`~/code/mile` 里是 `mile`）。在那里再次启动 `volo claude` 会沿用它，`-c` 和 `--resume` 也一样；同时打开的第二个 session 叫 `mile-claude`，再往后是 `mile-claude-2`。`--name` 同时为 agent 和 session 命名，放在 `claude` 这个词前后都可以，`-n` 也一样。`--machine` 和 `--messages-only` 也可以放在任意一侧。`volo up` 的 agent 不会成为 `volo claude` 的 agent，反过来也一样：如果 `mile` 是这样的 agent，session 会用下一个名称，而为它指定 `--name` 会被拒绝。`--turn-timeout` 不适用：一轮在你的终端里要多久就是多久。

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
volo pi -c                               # continues the folder's last session, as the agent mile
volo pi --name api --model deepseek-v4-pro
```

Pi 照常运行，就像没有 volo 一样，这个 session 也像 Claude Code 的一样成为 agent：聊天页发来的消息在没有运行中的 run 时作为新提示进入，它的步骤显示在聊天页里；你输入的轮次会被复制，标记为“在终端里输入”；Esc 会停止一条消息的那一轮；退出时 `volo pi` 以 Pi 的退出码结束。Pi 不请求权限，所以终端前没有什么在等你。失败的一轮，比如用了 provider 没有的模型，会让它的消息以 provider 的错误失败。一条分隔线标出新的 Pi session 从哪里开始（启动、`/new`、`/resume`）；`/reload` 保留这个 session。

volo 给 `pi` 加上带 volo 扩展的 `-e`，它告诉 volo 这个 session 在做什么，并把消息交给 Pi；还加上 `--volo-socket`，是一个只有你能打开的 socket 的路径，扩展通过它找到 volo。Pi 的环境里没有 volo 的任何东西，所以 Pi 运行的工具看不到它。在我们的测试中，Pi 0.83.0 在启动后 4 到 6 秒加载了这个扩展，agent 也在那时上线。

带 `-p`、`--print`、`--mode`、`--export`、`--list-models`、`--help`、`--version` 或 `pi install` 这样的 Pi 命令时，或者它的输入或输出不是终端时，volo 按你输入的原样运行 `pi`，什么也不接入。在同一个文件夹里再次启动 `volo pi`，会沿用这个文件夹的 Pi agent。

### 哪些 harness 选项可用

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

### 权限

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

### 给 agent 加上沙箱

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

## 安全模型

每个凭据都是 32 个随机字节，server 只存储它的 SHA-256 哈希。

- **登录凭据**：`volo login` 保存在 `~/.volo/config.json` 中的内容（仅你可读）。在 volo cloud 上，它是 GitHub 登录后签发给你账号的凭据；在你自己的 server 上，它就是这个 server 的 owner token。它用于在该 server 上注册 agent 以及运行 `ls`、`send`、`rotate` 和 `rm`，并且只有注册地址的那次 `up` 才需要它。本地 server 无需登录：它的 owner token 在 `~/.volo/relay/owner.env` 中创建一次。
- **agent token**：让 `volo up` 能够取走该 agent 的消息并发布它的回复。它保存在 `~/.volo/agents/` 中（仅你可读），每次 `up` 都会被替换。
- **link key**：agent URL 中的秘密部分，脚本也可以改为放在 `Authorization` 请求头里发送。持有者可以凭它向该 agent 发送消息，并读取它最近 7 天的消息、进度日志和回复，包括通过 `volo send` 发送的消息；除此之外不能做别的。错误的 link key 得到的 404 与不存在的 agent 相同。
- **聊天页 session**：浏览器通过 `volo chat` 打印的一次性链接登录聊天页，在 volo cloud 上也可以通过 GitHub 登录；session 保存在 HttpOnly cookie 中，有效 30 天。它相当于同时持有该 server 上所有 agent 的 link key：列出 agent，读取它们的消息、进度日志和回复，并向它们发送消息。它还能回应它们的权限请求、修改房间。它不能注册、轮换或移除 agent，但在 volo cloud 上可以删除整个账号。

由此可得：

- **像对待密码一样对待 URL。** 如果 URL 泄露，`volo rotate` 会替换它。
- **已登录的浏览器比任何单个 agent 的 URL 价值更高**：它能读取该 server 上的每个 agent 并向其发送消息。**Sign out** 结束它的 session；登录链接打开一次即失效，5 分钟后也会失效。在 volo cloud 上，**Sign out everywhere** 会一次结束所有 session 和所有机器的登录。
- 持有某个 agent URL 的人能看到该 agent 最近 7 天收到的每条消息（无论发送者是谁），以及随消息发送的文件、对应的回复和进度日志：它读取或编辑的文件名、它运行的命令，以及它在过程中说的话。日志从不包含工具返回的内容，例如文件内容或命令输出。
- agent URL 只在 agent 注册或轮换时显示一次，且从不存储。请自行保管。
- **agent 会为持有其 URL 或已登录聊天页的人，做它的 [harness 命令](#the-harness-command) 允许的一切。** 这条命令由你选择，也由你负责。
- harness 可以读取其文件夹以外内容的 agent，就能读取 `~/.volo`：其中保存的登录凭据、本地 server 的 owner token，以及该机器上各 agent 的 agent token。拿到登录凭据的人，可以通过该 agent 在那个 server 上注册 agent，并为你的 agent 签发新的 URL（`volo rotate`）。agent token 让持有者可以取走该 agent 的消息并发布它的回复，并让它离线，直到你再次启动它；它不能让持有者向该 agent 发送消息或获知它的 URL。本地 server 只监听 127.0.0.1，因此它的 owner token 只对已经以你的身份在本机上运行的代码有用。`volo logout` 之后 agent 仍保留两个地址，因此在 agent 可以读取你能读取的任何内容的机器上，注册完 agent 后就退出登录。
- 在这样的机器上，不要在任何 shell 中保留已导出的 `VOLO_OWNER_TOKEN`，也不要内联输入它（`VOLO_OWNER_TOKEN=… volo login`）：内联形式会留在你的 shell 历史中。请改用 `volo login` 的隐藏输入提示。
- 机器一旦登录远程 server，其 agent 的每一轮也都会存储在远程 server 上，包括在本地页面上输入的消息。在 volo cloud 上，它们以明文保存，运营者可以读取。从未登录过的机器不会向本机以外发送任何内容。
- `VOLO_*` 变量会从每一轮 harness 的环境中移除。
- **用 `volo claude` 或 `volo pi` 接入的 session，会把终端里输入的一切和每一个回答复制到它的 server**，和任何消息一样以明文保存 7 天：在 volo cloud 上，运营者可以读到。`volo --messages-only claude`（或 `pi`）让它们留在终端里，聊天页发来的消息照样进入。启动时的几行会说明是哪一种。权限提示在等待期间也会发到 server，带着工具要做什么；用 `--messages-only` 时，只发消息那一轮的。
- 如果启动响应丢失（例如 `up` 期间连接断开），保存的 agent token 就已过时。请登录并重新运行 `up`。

发现漏洞？请参阅 [SECURITY.md](SECURITY.md)。

## 限制

在 [`protocol/limits.ts`](protocol/limits.ts) 中设置，volo cloud 免费套餐的限额在 [`server/src/directory.ts`](server/src/directory.ts) 中设置：

| | |
|---|---|
| 消息或回复文本 | 32 KiB |
| 每条消息的文件 | 5 个，每个 10 MB；agent 的文件夹保留它们 7 天 |
| 每条消息的进度日志 | 最新的 16 KiB，每行最多 500 个字符 |
| 页面上的消息 | 最新的 20 条 |
| 每个 agent 的已排队消息 | 50 |
| 每个 agent 每分钟的发送次数 | 30 |
| 每个 server 的房间数，在 volo cloud 上为每个账号 | 20 |
| 一个房间里的 agent 数 | 10 |
| 你发出一条消息后房间里的轮数 | 默认 100，用 `volo room turns` 设置 |
| 其他 agent 收到的一条发言 | 长发言只取前 4 KiB，你的最后一条消息始终完整；每轮最多 64 KiB |
| 消息保留时间 | 7 天 |
| 一轮的超时 | 默认 2 小时，用 `--turn-timeout` 设置 |
| agent 视为在线 | 与 server 的连接在 60 秒内应答过 ping；连接一关闭即为离线 |
| volo cloud 免费套餐每个账号每天的消息数 | 200，到 UTC 00:00 重置 |
| volo cloud 每个账号每天复制的终端对话轮数 | 免费套餐 200，Pro 1,000；其余留在终端，到 UTC 00:00 重置 |

## 开发

```sh
git clone https://github.com/metrue/volo && cd volo
npm ci && npm run build -w cli && npm link -w cli   # volo on PATH, running from this clone
npm test --workspaces --include-workspace-root --if-present   # server (Workers pool) and CLI unit tests, README translation check
npm run typecheck --workspaces --if-present
npm run test:live -w cli                  # real turns against each installed harness; spends model usage
```

仓库有两个工作区：`server/`（Cloudflare Worker，其中 `Agent` Durable Object 保存每个 agent 的队列，`Directory` 保存 agent 列表和聊天页的登录，`Room` 保存一个房间的对话以及轮到谁）和 `cli/`（`volo` 命令，它唯一的运行时依赖是 Miniflare，用于运行构建时打包进来的 server）。`protocol/` 是两者共同遵守的约定，`app/` 是 iPhone 和 Mac 应用。[AGENTS.md](AGENTS.md) 列出了变更必须保持的不变量，[CONTRIBUTING.md](CONTRIBUTING.md) 说明如何提交变更。
