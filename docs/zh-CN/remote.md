# 远程地址

agent 分布在多台机器上、跨越不同网络，并可从手机访问。每台机器登录一个远程 server 并主动向外连接到它，机器上的 agent 在本地地址之外获得一个远程地址。远程 server 是 volo cloud，或你自己在一台机器上运行的 server。

## volo cloud

在每台运行 agent 或发送消息的机器上：

```sh
volo login
```

它会打印一个代码并打开 GitHub，在那里输入该代码；这台机器随即登录 my.volo.science 上的 volo cloud。

- 免费套餐不限 agent 数量，每天 200 条消息（UTC）。一条消息是发给一个 agent 的一轮对话：[房间](chat.md#rooms)里 agent 进行的每一轮各算一条，agent 拒收的消息不计数。随消息发送的文件另有限额，每天 500 MB（Pro 为 2,500 MB），按收到文件的 agent 数计算。超出限额时，CLI 和聊天页会说明何时重置。Pro 每月 $5，每天 1,000 条消息，在聊天页的用量卡片里购买和管理。套餐见 [volo.science](https://volo.science/zh/#pricing)。
- 消息以明文在 volo cloud 上保存 7 天，以便离线过的浏览器或 agent 补上进度，而运营者可以读取它们。如果希望消息不被别人读到，请使用[你自己的 server](#your-own-server)。
- volo cloud 还会统计每个账号的消息和对话轮次，从不包含其内容，统计数据保留 90 天，用于运营和定价。删除账号后，这些数据不再与你关联。
- volo cloud 接受的账号数量有限。名额满后，新登录的用户会进入候补名单，并在之后再次登录时按顺序获准加入。

## 你自己的 server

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

然后在每台运行 agent 或发送消息的机器上登录它，需先在该机器上[安装 CLI](start.md#install-the-cli)：

```sh
volo login --host https://agents.example.com
```

`login --host` 会提示输入 owner token 且不回显：从密码管理器粘贴后按 Enter。在脚本中，它改为读取 `VOLO_OWNER_TOKEN`。每个登录的人持有的都是同一个 owner token，所以他们每个人都能给 server 上的每个 agent 发消息，并读取所有对话。只应访问一个 agent 的程序应改用该 agent 的 URL（参见 [agent 及其页面](chat.md#agents-and-their-pages)）。

和 server 运行在一起、并且你愿意把 owner token 交给它的程序（例如同一个 pod 里的聊天机器人），不需要把任何 agent 的 URL 复制给它。它可以列出 `volo up` 已经连上的 agent，并给其中一个发消息：

```sh
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" http://127.0.0.1:8787/agents
curl -H "Authorization: Bearer $VOLO_OWNER_TOKEN" -d '{"text":"Run the tests"}' http://127.0.0.1:8787/agents/app-laptop/messages
```

第一条返回每个 agent 的 `id`、`address` 以及是否 `online`，所以程序能分清 agent 是离线还是正忙。第二条返回 202，带上消息和它的 `statusUrl`，用同样的请求头读取，方式与 agent 自己的 URL 相同（参见 [agent 及其页面](chat.md#agents-and-their-pages)）。

如果要通过隧道访问 server（例如 `kubectl port-forward`），请把它转发到 8787 以外的本地端口，因为 volo 在 8787 上运行每台机器自己的 server，然后登录到那个端口：`volo login --host http://127.0.0.1:8799`。

如果代理的证书来自你们自己的证书颁发机构，请在登录前，在每台机器上、以及任何调用该 server 的程序中，把 `NODE_EXTRA_CA_CERTS` 设为该机构的 `.pem` 文件。

如果私有网络里唯一稳定的地址是明文 http，前面也没有终止 TLS 的代理，请在两条命令上都加 `--http`：

```sh
volo serve --url http://volo.internal:8787 --data /var/lib/volo --http
volo login --host http://volo.internal:8787 --http
```

这样 owner token、每条消息以及聊天页面的登录都会不加密地经过这个网络，网络上的任何人都能读到。只在你信任的网络上使用。不加 `--http` 时，volo 会拒绝本机以外的明文 http 地址。

## 在任何地方启动 agent

在任意已登录的机器上，`volo up` 会在每个 agent 的本地地址之外给它一个远程地址：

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

已在本地运行过的 agent 会在下次 `up` 时获得远程地址；其本地 URL 保持不变，且只打印新的 URL。

在手机上打开远程聊天页并添加到主屏幕。浏览器第一次打开它时，用 `volo chat` 打印的链接登录，在 volo cloud 上也可用 GitHub 登录。在任意已登录的机器上，`volo ls` 列出所有机器上的所有 agent，`volo send build@home-box "…"` 可向其中任何一个发送消息。

在每台机器上运行 `volo up`，以保持其 agent 可访问。在 systemd 这样的服务管理器下，用 `volo up --watch`，它会留在前台。

## 一个 agent 在多个 server 上

一台机器可以登录不止一个 server，比如 volo cloud 和你团队的 server。每次 `volo login` 增加一个，`volo logout --host <server>` 退出一个。新的 agent 仍然放到第一次登录的 server 上。要把 agent 放到另一个 server 上，启动它时用该 server 的主机名指明：

```sh
volo login --host https://agents.example.com
volo up claude --name app --server agents.example.com
```

- **`--server` 是增加。** 用 `--server` 启动的新 agent 放到指明的 server 上，而不是第一次登录的那个。已经在其他 server 上的 agent 保留它们，并多出这一个。之后的 `volo up` 不需要 `--server`：agent 保留它的 server。
- **到处都是同一个对话。** agent 仍然只有一个 session。来自它任一 server 的消息都在其中运行，每一轮都会复制到其他 server。agent 所在的任何 server 的运营者都能读到它的整个对话，所以某个 server 不该看到的工作，请在同一文件夹里用另一个 `--name` 再启动一个 agent。
- **房间。** 一个房间只在一个 server 上，一个 agent 同时只在一个房间里。`volo room add` 在第一次登录的 server 上新建房间，`--server <server>` 则建在另一个上。
- **离开一个 server。** `volo rm app@laptop --server agents.example.com` 会停止该 agent，并只在那个 server 上删除它及其对话。`volo up` 会在其余 server 上重新启动它。除本机自己的 server 外，agent 至少留在一个 server 上。

# 两个地址如何协同工作

- **同一个对话。** 发送到任一地址的消息都在该 agent 唯一的 session 中运行，每次一轮，最早的先运行。每一轮连同其实时日志和回复都会复制到另一个 server，页面会将复制来的一轮标记为“sent locally”或“sent remotely”。
- **仅限新的轮次。** 只有 agent 同时拥有两个地址之后的轮次才会被复制；机器登录之前发送的内容不会离开这台机器。
- **离线时照常工作。** 远程 server 不可达期间，本地地址照常工作。已完成的轮次会在该 server 恢复响应后复制过去，但不含实时日志。`ls`、`rotate` 和 `rm` 会指出未响应的 server，并对另一个 server 执行操作；待其恢复响应后，再次运行 `rm`。
- **登录仅针对远程 server。** 本地 server 无需登录。`volo logout` 还会在 server 上结束此次登录，并保留每个 agent 的远程地址，因为每个地址都依靠该 agent 自己保存的凭据运行；为新 agent 注册远程地址，以及 `rotate` 和 `rm`，都需要重新 `volo login`。
- **远程 server 必须运行此版本。** volo cloud 会保持最新；执行 `volo update` 后，用新版本重启你自己的 `volo serve`。遇到旧版本 server 时，`up` 会提示这一点，并只提供本地地址。`volo doctor` 会显示每个 server 运行的版本。
