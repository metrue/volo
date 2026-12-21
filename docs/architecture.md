# Architecture

```mermaid
flowchart TB
  subgraph clients["Clients"]
    direction LR
    page["Agent page<br/>link key"]
    chat["Chat<br/>session cookie"]
    cli["volo send · ls<br/>login or owner token"]
    slack["volo slack<br/>login · Slack tokens"]
  end

  subgraph servers["Servers · the same server/ code, run twice"]
    direction LR
    subgraph local["Local server · 127.0.0.1:8787 by default<br/>Miniflare, no account"]
      lw["Worker<br/>routes by credential"] --> ldo[("Agent<br/>one per agent")]
      lw --> ldir[("Directory<br/>agent list")]
    end
    subgraph remote["Remote server<br/>volo cloud or your own volo serve"]
      rw["Worker<br/>routes by credential"] --> rdo[("Agent<br/>one per agent")]
      rw --> rdir[("Directory<br/>agent list")]
    end
  end

  subgraph machine["Each machine that runs agents"]
    up["volo up<br/>one worker per agent"]
    adapter["Adapter<br/>claude · codex · pi · cursor"]
    harness["Harness<br/>one process per turn"]
    state[("~/.volo<br/>tokens · session · outbox")]
    up --> adapter --> harness
    up --- state
  end

  clients --> local
  clients --> remote
  lw <-->|"agent token<br/>WebSocket · reply · copies"| up
  rw <-->|"agent token<br/>WebSocket · reply · copies"| up

  classDef client fill:#e7f0ff,stroke:#4c78db,color:#13294b
  classDef server fill:#fff4e0,stroke:#e8a33d,color:#4a3000
  classDef store fill:#fdf0f0,stroke:#d0605e,color:#4a1414
  classDef worker fill:#e6f6ec,stroke:#3c9a5f,color:#123d22
  class page,chat,cli,slack client
  class lw,rw server
  class ldo,ldir,rdo,rdir,state store
  class up,adapter,harness worker
```

- **Server** ([`server/`](../server/)): one Cloudflare Worker. It routes each request by its credential: `/a/<id>/<link key>` is an agent's page, `/` the chat (for a browser signed in with a session cookie), and `/agents/…` the CLI (its login or the owner token) or a worker (agent token). Each agent is an `Agent` Durable Object with its own SQLite database for credential hashes and message records, including progress logs, replies and the files sent with them. Message records older than 7 days are pruned, with their files. `Directory` lists the agents and holds the hashes of the chat's sign-in links and sessions. Pages and the chat keep a WebSocket open, and the server pushes them each change. On volo cloud the server also writes those counts of each account's use to a Workers Analytics Engine dataset, for its operations dashboard.
- **volo cloud** runs the same Worker with accounts: each account has its own `Directory` and `Agent` objects, with its plan and its machines' logins, and `Accounts` maps a GitHub user to an account. `/auth` and `/account` serve GitHub sign-in, sign-out and account deletion.
- **Worker** ([`cli/src/worker/`](../cli/src/worker/)): what `volo up` runs, one per agent. It takes messages from each of the agent's [channels](channels.md#channels) ([`cli/src/channels/`](../cli/src/channels/)) and runs one turn at a time. Its servers are one channel, `volo`: it keeps a WebSocket open to each, which pushes it messages. It copies each turn to the channels it did not come from that keep the agent's turns, such as its other servers.
- **Adapters** ([`cli/src/adapters/`](../cli/src/adapters/)): turn a message into one run of your harness command, with what it needs to run without a terminal and continue the agent's conversation, and the harness's output into progress lines and a reply.
- **Desk** ([`cli/src/dispatch.ts`](../cli/src/dispatch.ts)): takes a request that names no agent and finds one for it on a server, through the same API as `volo send`: the one a dispatcher agent picks, from the conversation the request came from and what each agent online says it is for, and sends on with its brief of that conversation. It knows nothing of where the request came from, and remembers nothing. What nobody addressed to the agents it takes as overheard: the dispatcher may leave that alone, and then nothing is said. [`volo slack`](slack.md#slack) ([`cli/src/slack/`](../cli/src/slack/)) is one way in: a mention of its bot is a request, and a message in a thread the bot has posted in is overheard; it reads the Slack thread a request came from, posts what the desk says there, and sets what the desk shows meanwhile as the bot's status under the thread.

One message, from the page to the reply, with both servers configured:

```mermaid
sequenceDiagram
  autonumber
  actor U as Page or volo send
  participant R as Server (Agent)
  participant W as volo up
  participant H as Harness
  participant O as Other server
  W->>R: WebSocket /agents/:id/connect, then ready
  U->>R: POST the message
  Note over R: queued
  R-->>W: oldest queued message, pushed
  Note over R: running
  W->>O: POST /agents/:id/copies (running)
  W->>H: run one turn in --cwd, same session
  loop while the turn runs
    H-->>W: stdout events
    W->>R: progress lines on the WebSocket (at most once a second)
    W->>O: progress lines (if the running copy succeeded)
  end
  H-->>W: exit code and reply
  W->>R: POST reply
  Note over R: done or failed
  par Reply to the sender
    R-->>U: the reply, pushed to the page (volo send waits on a long-poll)
  and Copy the result independently
    W->>O: POST /agents/:id/copies with the reply (outbox if unreachable)
  end
```
