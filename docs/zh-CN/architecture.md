# 架构

```mermaid
flowchart TB
  subgraph clients["客户端"]
    direction LR
    page["agent 页面<br/>link key"]
    chat["聊天页<br/>session cookie"]
    cli["volo send · ls<br/>登录凭据或 owner token"]
    slack["volo slack<br/>登录凭据 · Slack token"]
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
  class page,chat,cli,slack client
  class lw,rw server
  class ldo,ldir,rdo,rdir,state store
  class up,adapter,harness worker
```

- **server**（[`server/`](../../server/)）：一个 Cloudflare Worker。它按凭据路由每个请求：`/a/<id>/<link key>` 是 agent 页面，`/` 是聊天页（供用 session cookie 登录的浏览器使用），`/agents/…` 供 CLI（它的登录凭据或 owner token）或 worker（agent token）使用。每个 agent 是一个 `Agent` Durable Object，拥有自己的 SQLite 数据库，存放凭据哈希和消息记录（包括进度日志、回复和随消息发送的文件）。超过 7 天的消息记录会连同其文件一起被清理。`Directory` 列出所有 agent，并保存聊天页登录链接和 session 的哈希。agent 页面和聊天页保持一条 WebSocket 连接，server 把每次变化推送给它们。在 volo cloud 上，server 还会把这些账号使用统计写入一个 Workers Analytics Engine 数据集，供其运营看板使用。
- **volo cloud** 运行同一个 Worker，并启用账号：每个账号有自己的 `Directory` 和 `Agent` 对象，保存它的套餐和各台机器的登录凭据；`Accounts` 把 GitHub 用户映射到账号。`/auth` 和 `/account` 提供 GitHub 登录、退出登录和删除账号。
- **worker**（[`cli/src/worker/`](../../cli/src/worker/)）：即 `volo up` 运行的进程，每个 agent 一个。它从 agent 的每个 [channel](channels.md#channels)（[`cli/src/channels/`](../../cli/src/channels/)）接收消息，并每次运行一轮。它的 server 是其中一个 channel，即 `volo`：它与每个 server 保持一条 WebSocket 连接，由 server 推送消息。它把每一轮复制到该轮并非来自的、保存 agent 各轮的 channel，比如它的其他 server。
- **适配器**（[`cli/src/adapters/`](../../cli/src/adapters/)）：把一条消息转换为你的 harness 命令的一次运行，并加上它在没有终端时运行、延续该 agent 对话所需的参数；再将 harness 的输出转换为进度行和一条回复。
- **Desk**（[`cli/src/dispatch.ts`](../../cli/src/dispatch.ts)）：接收没有指名 agent 的请求，并在某个 server 上为它找到一个 agent，使用的是与 `volo send` 相同的 API：即调度员 agent 根据请求所在的对话和每个在线 agent 自述的职责选出的那一个，调度员还会就那段对话为它写一份简报。它不关心请求来自哪里，也不记住任何东西。没有指明是说给 agent 的话，它当作旁听到的内容接收：调度员可以不理会，那样就什么都不说。[`volo slack`](slack.md#slack)（[`cli/src/slack/`](../../cli/src/slack/)）是其中一个入口：提到它的 bot 就是一条请求，而 bot 发过言的帖子里的消息是旁听到的；它读出请求所在的 Slack 帖子，把 Desk 说的话发到那里，并把 Desk 在此期间展示的内容设为 bot 在帖子下方的状态。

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
