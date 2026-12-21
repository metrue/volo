# 安全模型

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
- **agent 会为持有其 URL 或已登录聊天页的人，做它的 [harness 命令](harness.md#the-harness-command) 允许的一切。** 这条命令由你选择，也由你负责。
- **`volo slack` 以它所在机器的登录凭据行事，为任何能在 bot 所在频道里提到它、或能给它发私信的人服务**：他们中的任何人都能让该 server 上任何在线的 agent 运行一轮。请求之前在其帖子或频道里说过的话，会随请求一起发送给调度员和接手请求的 agent，并保存在它们的对话里。在 bot 发过言的帖子里，每条消息都会这样发给调度员，无论它是不是请求。它的 Slack token 让持有者能读取 bot 所在的频道并以它的身份发言；像保管 owner token 那样保管它们。agent 的 `about`，无论是用 `--about` 写下的还是取自其文件夹的 README，都会和 `volo up` 报告的其他信息一起发送到它的 server。
- **`volo slack --mailbox` 不需要登录，也不核对任何人。** 任何能提到它的 bot 的人，都能让任何从它拉取的 agent 运行一轮，并带上之前说过的话。任何能连到它端口的人，都能用 agent 的名字拉取它的请求以及之前说过的话，并以 bot 的身份在这些帖子里发言。把这个端口放在你信任的私有网络里。agent 的回复可以把工作交给同一帖子里的其他 agent，在有人再次在那里发言之前，最多连续 20 次。
- harness 可以读取其文件夹以外内容的 agent，就能读取 `~/.volo`：其中保存的登录凭据、本地 server 的 owner token，以及该机器上各 agent 的 agent token。拿到登录凭据的人，可以通过该 agent 在那个 server 上注册 agent，并为你的 agent 签发新的 URL（`volo rotate`）。agent token 让持有者可以取走该 agent 的消息并发布它的回复，并让它离线，直到你再次启动它；它不能让持有者向该 agent 发送消息或获知它的 URL。本地 server 只监听 127.0.0.1，因此它的 owner token 只对已经以你的身份在本机上运行的代码有用。`volo logout` 之后 agent 仍保留两个地址，因此在 agent 可以读取你能读取的任何内容的机器上，注册完 agent 后就退出登录。
- 在这样的机器上，不要在任何 shell 中保留已导出的 `VOLO_OWNER_TOKEN`，也不要内联输入它（`VOLO_OWNER_TOKEN=… volo login`）：内联形式会留在你的 shell 历史中。请改用 `volo login` 的隐藏输入提示。
- 机器一旦登录远程 server，其 agent 的每一轮也都会存储在远程 server 上，包括在本地页面上输入的消息；在多个 server 上的 agent，每一轮都会存储在每个 server 上。在 volo cloud 上，它们以明文保存，运营者可以读取。从未登录过的机器不会向本机以外发送任何内容。
- `VOLO_*` 变量会从每一轮 harness 的环境中移除。
- **用 `volo claude`、`volo pi` 或 `volo cursor` 接入的 session，会把终端里输入的一切和每一个回答复制到它的 server**，和任何消息一样以明文保存 7 天：在 volo cloud 上，运营者可以读到。`volo --messages-only claude`（或 `pi`、`cursor`）让它们留在终端里，聊天页发来的消息照样进入。启动时的几行会说明是哪一种。权限提示在等待期间也会发到 server，带着工具要做什么；用 `--messages-only` 时，只发消息那一轮的。
- 如果启动响应丢失（例如 `up` 期间连接断开），保存的 agent token 就已过时。请登录并重新运行 `up`。

发现漏洞？请参阅 [SECURITY.md](../../SECURITY.md)。

# 限制

在 [`protocol/limits.ts`](../../protocol/limits.ts) 中设置，volo cloud 免费套餐的限额在 [`server/src/directory.ts`](../../server/src/directory.ts) 中设置：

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
