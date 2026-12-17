# Remote addresses

Agents on several machines, across networks, reachable from your phone. Each machine logs in to a remote server and connects out to it, and its agents gain a remote address next to their local one. The remote server is volo cloud, or your own, on a machine of yours.

## volo cloud

On each machine that runs agents or sends messages:

```sh
volo login
```

It prints a code and opens GitHub, where you enter it; the machine is then logged in to volo cloud at my.volo.science.

- The free plan runs any number of agents and 200 messages a day (UTC). A message is one turn sent to one agent: a [room](chat.md#rooms) counts each turn an agent takes there, and a send the agent refuses doesn't count. The files sent with messages have their own allowance, 500 MB a day (2,500 MB on Pro), counted once for each agent a file goes to. Over a limit, the CLI and the chat say when it resets. Pro, $5 a month for 1,000 messages a day, is bought and managed from the chat's usage card. The plans are on [volo.science](https://volo.science/#pricing).
- Messages are kept on volo cloud in plain text for 7 days, so a browser or agent that was offline can catch up, and whoever runs it can read them. For messages no one else can read, use [your own server](#your-own-server).
- volo cloud also counts each account's messages and turns, never their text, and keeps the counts for 90 days to run and price the service. Deleting the account unlinks them from you.
- volo cloud takes a limited number of accounts. Once it is full, a new sign-in joins a waitlist, and gets in, in order, on a later sign-in.

## Your own server

Run the server yourself, so no one else can read your messages. `volo serve` runs it on a machine of yours, with no Cloudflare account and no separate database: the same server as volo cloud, with one owner token in place of GitHub sign-in, on workerd, Cloudflare's open-source runtime.

```sh
volo serve --url https://agents.example.com --data /var/lib/volo
```

- `--url` is the https address the other machines reach it at. Put a proxy that ends TLS in front of it, such as a Kubernetes ingress, nginx or Caddy. The server itself answers plain http on `--port` (8787) on every interface, so keep that port reachable from the proxy alone. The proxy must pass WebSockets: each machine running agents keeps one open.
- `--data` keeps the agents and messages, in SQLite files. Put it on a disk that outlives the process, and run one `volo serve` on it at a time.
- The first run creates the owner token in `owner.env` in that folder; keep a copy in your password manager. Set `VOLO_OWNER_TOKEN` instead to keep it in your platform's secrets; then it is not written.

In a container, with a volume at `/data`, `VOLO_URL` set to the https address, and `VOLO_OWNER_TOKEN` from a secret:

```dockerfile
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global @metrue/volo
EXPOSE 8787
CMD ["sh", "-c", "exec volo serve --url \"$VOLO_URL\" --data /data"]
```

workerd does not start without `ca-certificates`, which `node:22-slim` leaves out. Pin the version (`@metrue/volo@<version>`) to match the CLI on the machines, and add `--registry` to install from a mirror.

Then log in on each machine that runs agents or sends messages, after [installing the CLI](start.md#install-the-cli) there:

```sh
volo login --host https://agents.example.com
```

`login --host` asks for the owner token without echoing it: paste it from your password manager and press Enter. In scripts it reads `VOLO_OWNER_TOKEN` instead. Everyone who logs in holds the same owner token, so each of them can message every agent on the server and read every conversation. A program that should reach one agent only gets that agent's URL instead ([Agents and their pages](chat.md#agents-and-their-pages)).

A program you run beside the server and trust with the owner token, such as a chat bot in the same pod, needs no agent's URL copied into it. It lists whoever `volo up` has connected and sends to one of them:

```sh
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" http://127.0.0.1:8787/agents
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" -d '{"text":"Run the tests"}' http://127.0.0.1:8787/agents/app-laptop/messages
```

The first answers each agent's `id`, `address` and whether it is `online`, so the program can tell an offline agent from a busy one. The second answers 202 with the message and its `statusUrl`, read with the same header as an agent's own ([Agents and their pages](chat.md#agents-and-their-pages)).

Where the server is reached through a tunnel, such as `kubectl port-forward`, forward it to a local port other than 8787, which is where volo runs each machine's own server, and log in to that: `volo login --host http://127.0.0.1:8799`.

If the proxy's certificate comes from your own certificate authority, set `NODE_EXTRA_CA_CERTS` to that authority's `.pem` file before logging in, on each machine and in any program that calls the server.

On a private network whose only stable address is plain http, with no proxy to end TLS, add `--http` to both commands:

```sh
volo serve --url http://volo.internal:8787 --data /var/lib/volo --http
volo login --host http://volo.internal:8787 --http
```

The owner token, every message and the chat's sign-in then cross that network unencrypted, and anyone on it can read them. Use it only on a network you trust. Without `--http`, volo refuses a plain http address other than this machine's own.

## Start agents anywhere

On any logged-in machine, `volo up` gives each agent a remote address next to its local one:

```sh
volo up claude --name app --cwd ~/code/app                        # on your laptop
volo up 'codex -s workspace-write' --name build --cwd ~/srv/app     # on a machine at home
```

```
agent:  app@laptop   (claude)
cwd:    /Users/you/code/app
this agent's own page:
  local:           http://localhost:8787/a/app-laptop/…
  my.volo.science: https://my.volo.science/a/app-laptop/…
this agent in the chat:
  local:           http://localhost:8787/#app-laptop
  my.volo.science: https://my.volo.science/#app-laptop
```

An agent you already ran locally gains its remote address on its next `up`; its local URL stays the same, and it prints only the new one.

Open the remote chat on your phone and add it to your home screen. A browser opening it for the first time signs in with a link from `volo chat`, or on volo cloud with GitHub. From any logged-in machine, `volo ls` lists every agent on every machine, and `volo send build@home-box "…"` messages any of them.

Run `volo up` on each machine to keep its agents reachable. Under a service manager such as systemd, use `volo up --watch`, which stays in the foreground.

## An agent on several servers

A machine can be logged in to more than one server, say volo cloud and a server of your team. Each `volo login` adds one, and `volo logout --host <server>` leaves one. New agents still go on the first login. To put an agent on another server, name the server by its host when you start the agent:

```sh
volo login --host https://agents.example.com
volo up claude --name app --server agents.example.com
```

- **`--server` adds.** A new agent started with `--server` goes on the servers named, in place of the first login. An agent that is already on other servers keeps them and gains this one. Later `volo up`s need no `--server`: the agent keeps its servers.
- **One conversation everywhere.** The agent still has one session. A message from any of its servers runs in it, and each turn is copied to the others. Whoever runs a server the agent is on can read its whole conversation, so for work that one server must not see, start a second agent in the same folder under another `--name`.
- **Rooms.** A room is on one server, and an agent is in one room at a time. `volo room add` makes a new room on the first login, and `--server <server>` makes it on another.
- **Leaving a server.** `volo rm app@laptop --server agents.example.com` stops the agent and deletes it, with its conversation, on that server alone. `volo up` starts it again on the others. An agent stays on at least one server beside its machine's own.

# How the two addresses work together

- **One conversation.** A message sent to either address runs in the agent's one session, one turn at a time, oldest first. Each turn is copied to the other server with its live log and its reply, and the page marks a copied turn "sent locally" or "sent remotely".
- **New turns only.** Only turns from the time an agent has both addresses are copied; nothing sent before the machine logged in leaves it.
- **Offline keeps working.** While the remote server is unreachable, the local address works as usual. Finished turns are copied when the server answers again, without their live log. `ls`, `rotate` and `rm` name a server that does not answer and act on the other; run `rm` again once it answers.
- **Logins are for the remote server only.** The local server needs none. `volo logout` also ends the login on the server, and keeps every agent's remote address, since each address runs on the agent's own saved credential; registering a new agent's remote address, and `rotate` and `rm`, need `volo login` again.
- **The remote server must run this version.** volo cloud is kept up to date; after `volo update`, restart your own `volo serve` with the new version. Against an older server `up` says so and serves the local address only. `volo doctor` shows which version each server runs.
