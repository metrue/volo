# 命令

| 命令 | 作用 |
|---|---|
| `volo up <harness command>` | 首次运行时为 agent 分配本地地址，已登录时还分配远程地址；之后从两个地址处理它的消息，直到停止，每条消息运行一次 [harness 命令](harness.md#the-harness-command)：`claude`、`codex`、`pi` 或 `cursor-agent`，它自身的选项放在引号里，例如 `volo up 'claude --model opus'`。如果本地 server 未运行，则启动它。volo 的选项，放在它前面或后面都可以：`--watch`（留在这个终端里并在这里显示 agent 的步骤，而不是在后台运行），`--name <name>`（默认：该文件夹中已有的该 harness 的 agent，否则为新名称，如 `volo-swift-falcon`），`--machine <m>`（默认：主机名），`--cwd <dir>`（默认：当前文件夹），`--turn-timeout <minutes>`（默认 120），`--new`（让 agent 开始一个新的对话，见[下文](harness.md#start-a-new-conversation)），`--server <server>`（把 agent 放到本机已登录的某个 server 上，用其主机名指明；见[一个 agent 在多个 server 上](remote.md#an-agent-on-several-servers)），`--channel <name>[=<value>]`（也从某个 channel 接收消息；其中没有 `volo` 时只从这些 channel 接收；见 [Channel](channels.md#channels)），`--about <text>`（agent 负责什么，最多 300 个字符，之后的 up 会保留；`--about ''` 会清除它，文件夹中 `README.md` 或 `AGENTS.md` 的第一段会重新代为说明；见 [Slack](slack.md#what-an-agent-is-for)）。 |
| `volo claude\|codex\|cursor\|pi [<its options>] --channel <name>[=<value>]... [--about <text>] [--new]` | 用该 harness 处理 agent 的 channel，在前台运行直到按 Ctrl-C，每条消息一轮，和 `volo up --channel … --watch` 一样：有没有终端都可以，比如在容器里。agent 用 `--name` 命名，否则以 Claude Code 的 `--agent` 命名；其他 agent 被告知的它的职责是 `--about`，否则是那个 agent 的 `description`。Slack 团队用 `--channel slack=<bot url>`；见[全天候运行](agent-team.md#run-it-24x7)。 |
| `volo slack --mailbox <port>` | 不用 server 应答 Slack，直到按 Ctrl-C：bot 为每个 agent 保留一个邮箱，agent 以自己的名字从这个端口拉取请求并回复，不需要任何凭据（`--channel slack=<bot url>`）。请求交给它开头写明名字的 agent、它所在帖子已交给的 agent，或唯一的那个；见[不用 server](slack.md#without-a-server-mailboxes)。`@volo agents` 列出这些 agent 以及每个的情况，该端口上的 `GET /agents` 以 JSON 给出同样的内容。 |
| `volo [--name <name>] [--machine <m>] [--messages-only] claude\|pi\|cursor [<its options>]` | 照常在这个终端里运行 Claude Code、Pi 或 Cursor，并在它运行期间把这个 session 作为一个 agent 提供服务：见[接入你自己打开的 session](harness.md#join-a-session-you-opened-yourself)。agent 以文件夹命名，或用 `--name` 命名，它同时也为 session 命名（Cursor 的 session 没有名称）。volo 的选项放在 `claude`、`pi` 或 `cursor` 这个词的哪一侧都可以。以 harness 的退出码结束。 |
| `volo login [--host <server-url> [--http]]` | 用 GitHub 让本机登录 volo cloud；或用 `--host` 加 owner token 登录你自己的 server。此后启动的 agent 会获得远程地址。一台机器可以登录多个 server：新的 agent 放到第一个上，用 `volo up --server` 放到另一个上。 |
| `volo logout [--host <server>]` | 在本机和 server 上结束本机的远程登录；登录了多个时，用 `--host` 指明是哪一个。agent 保留它们的地址。 |
| `volo ls [<name@machine>] [-l] [--json]` | 列出你的 agent：每个上次使用的模型、是否在线、已运行多久，以及收件箱中有多少条消息在等待。本机未运行的 agent 显示为 `stopped`。`-l` 或指定地址时显示每个 agent 的详细信息：它负责什么、它的模型、文件夹，以及它在每个 server 上的状态和[聊天页](chat.md#one-chat-for-all-agents)中它的对话链接。`--json` 以 JSON 打印同样的内容：一个列表，指定地址时为那一个 agent；时间为 ISO 8601，未应答的 server 记为 `unknown`。 |
| `volo send <name@machine> [<text>] [--file <path>]... [--json]` | 发送一条消息并打印回复；agent 有本地地址时经由本地 server 发送。`--file` 附上一个文件，最多 5 个，每个不超过 10 MB。`--no-wait` 在消息排队后即返回。`--json` 打印消息的 `id`、`status`，以及它的 `reply` 或 `error`。 |
| `volo rotate <name@machine>` | 为该 agent 的每个地址签发并打印新的 URL；旧 URL 随即失效。 |
| `volo down [<name@machine>] [--all]` | 让这个文件夹的 agent 下线，或者指定的那一个，或者这台机器上所有 `volo up` 的 agent。它们保留名称、页面和对话，`volo up` 会让它们恢复。用 `volo claude`、`volo pi` 或 `volo cursor` 打开的 session 在它的终端里退出。 |
| `volo logs [<name@machine>] [-f] [-n <lines>]` | 打印这个文件夹的 agent（或指定的那一个）日志的最后 50 行：每条消息到达的时刻、agent 的步骤，以及每一轮如何结束。`-f` 会持续打印 agent 新写入的内容，直到按 Ctrl-C；`-n` 设定行数。agent 在后台运行时，或作为用 `volo claude` 或 `volo pi` 打开的 session 运行时，会写日志；加了 `--watch` 时，它的步骤显示在那个终端里。 |
| `volo rm <name@machine> [--server <server>]` | 先让该 agent 下线，再从它所在的每个 server 删除它及其消息。加上 `--server` 则只在那个 server 上删除：之后 `volo up` 会在其余 server 上重新启动它。 |
| `volo room [--json]` | 列出你的[房间](chat.md#rooms)：每个房间里的 agent、谁在工作，以及你上一条消息之后已进行的轮数。`--json` 以 JSON 打印它们，每个房间注明所在的 server。 |
| `volo room add <room> <agent>... [--server <server>]` | 把 agent 移进一个房间，房间不存在时新建：建在第一次登录的 server 上，或 `--server` 指明的 server 上。agent 写作 `api`，两台机器上有同名 agent 时写作 `api@laptop`。 |
| `volo room rm <room> [<agent>...]` | 把 agent 移出房间；不写 agent 时删除这个房间及其对话。 |
| `volo room pause <room>`, `volo room resume <room>` | 让房间停住，或让它继续。 |
| `volo room turns <room> <n>` | 设置你发出一条消息后 agent 们最多可进行多少轮；`none` 表示不设上限。 |
| `volo send <room> <text> [--json]` | 以队长的身份向房间发言，并打印每个 agent 的发言，直到房间安静下来。`--no-wait` 立刻返回。`--json` 在房间安静或暂停后打印所有发言，以及离线或这一轮失败的 agent。 |
| `volo chat` | 为每个 server 打印一个一次性链接，让浏览器登录[聊天页](chat.md#one-chat-for-all-agents)。 |
| `volo slack --dispatcher <name@machine> [--server <server>]` | 为本机登录的第一个 server（或 `--server` 指明的那个）上的 agent 应答 Slack，直到按 Ctrl-C：请求交给它开头写明的 agent，或调度员根据之前说过的话选出并为之写简报的 agent，回复发在帖子里。它读取 `SLACK_APP_TOKEN` 和 `SLACK_BOT_TOKEN`；见 [Slack](slack.md#slack)。 |
| `volo serve [--port <port>]` | 在前台运行本地 server。`up` 会自行在后台启动它。 |
| `volo serve --url <https url> --data <folder> [--port <port>] [--http]` | 在本机运行 server，供同一网络中的机器使用，无需 Cloudflare 账号。它的状态和 owner token 保存在该文件夹中。在这里和 `login` 上都加 `--http` 时，地址可以是明文 http，仅用于你信任的私有网络（[你自己的 server](remote.md#your-own-server)）。 |
| `volo update` | 当 volo 是用 `install.sh` 或 `npm install -g` 安装时，安装最新版本，然后像 `volo doctor --fix` 那样，用新版本重新启动本机正在运行的 agent。 |
| `volo uninstall` | 把 volo 从本机和它的 server 上移除：先列出要移除的内容并询问（`--yes` 跳过询问）。每个 agent 连同其消息从它所在的每个 server 上删除，然后结束本机在那里的登录；接着停止本机运行的 agent 和本地 server，并删除 `~/.volo`、volo 放在每个 agent 文件夹里的内容（`.volo/uploads` 和它的 Cursor hooks）以及命令本身。有 server 不应答时，它会在本机删除任何东西之前停下；`--offline` 则继续，把那些 agent 留在那里。`--keep-install` 保留命令。它保留你的 volo cloud 账号、`volo serve --data` 文件夹，以及你的 harness 和它们的会话。 |
| `volo doctor [--fix] [--json]` | 检查此 CLI 是否为最新版本、本地 server 及让它保持运行的 worker、本机已登录的每个 server（能否连通、登录凭据、版本、Cloudflare 每日额度），以及本机保存的每个 agent（它的 harness 是否在 PATH 中且已登录，它的文件夹），并给出每个问题的修复方法。`--fix` 会删除已不再运行的 worker 的记录，并用此版本重新启动旧版本 volo 的 worker：同一个 agent、同一个文件夹、同一条 harness 命令，在后台运行，对话保留。只要其中有一个正在处理消息，或有一个无法按原样重新启动（用 `volo claude` 或 `volo pi` 打开的 session，或 0.16 之前未使用 `--permissions full` 运行的 agent），它就一个也不会停止；它会指出是哪一个，以及该运行什么。`--json` 打印 `ok`，以及每项检查的 `result`（`ok`、`problem` 或 `note`）、`text` 和 `fix`。 |
| `volo --version` | 打印已安装的版本。 |

`ls`、`send`、`rotate`、`rm`、`room` 和 `chat` 在本地 server 运行时使用本地 server，并使用本机已登录的每个 server。对于本机带本地地址的 agent，`rotate`、`rm` 和 `ls <name@machine>` 会启动本地 server，之后它会自行停止。`login` 会列出本机正在运行、重启后才会获得远程地址的 agent。
