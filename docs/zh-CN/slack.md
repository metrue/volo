# Slack

在 Slack 里提出请求，负责这项工作的 agent 会在帖子里回复。`volo slack` 运行在你团队的机器所登录的 server 旁边，例如[你自己的 server](remote.md#your-own-server)。在频道里提到这个 bot，或直接给它发私信，消息就会交给该 server 上在线的某个 agent，它的回复会发在帖子里，之后在这个帖子里继续说就不必再提到它。由一个你选定的 agent，即调度员，来决定交给哪一个。不用 server 时，bot 改为给每个 agent 保留一个邮箱：见[不用 server](#without-a-server-mailboxes)。

## 配置

1. **创建 Slack app。** 在 [api.slack.com/apps](https://api.slack.com/apps) 选择 **Create New App**，再选 **From a manifest**，然后粘贴：

   ```yaml
   display_information:
     name: volo
   features:
     bot_user:
       display_name: volo
       always_online: true
     app_home:
       messages_tab_enabled: true
       messages_tab_read_only_enabled: false
   oauth_config:
     scopes:
       bot:
         - app_mentions:read
         - chat:write
         - channels:history
         - groups:history
         - im:history
         - mpim:history
         - users:read
   settings:
     event_subscriptions:
       bot_events:
         - app_mention
         - message.channels
         - message.groups
         - message.im
         - message.mpim
     socket_mode_enabled: true
   ```

   把它安装到工作区，并复制它的 **Bot User OAuth Token**（`xoxb-…`）。在 **Basic Information** 的 **App-Level Tokens** 下，生成一个带 `connections:write` 权限的 token（`xapp-…`）。Socket Mode 不需要公网 URL：bot 主动连接 Slack。

   `message.channels`、`message.groups` 和 `message.mpim` 这三个事件让你可以在帖子里不提到 bot 就继续说下去。没有它们的 app 只应答提到它的消息和私信。要给已有的 app 加上，打开 **Event Subscriptions** 下的 **Subscribe to bot events**，加上这三个并保存。

2. **启动调度员。** 它和其他 agent 一样，运行在一台登录了该 server 的机器上。它只读不写，所以一个空文件夹就够了：

   ```sh
   mkdir -p ~/dispatch && cd ~/dispatch
   volo up claude --name dispatch --about "Routes Slack requests to agents"
   ```

3. **说明每个 agent 负责什么**：在每位同事的机器上用 `--about` 写明（见[agent 负责什么](#what-an-agent-is-for)）：

   ```sh
   volo up claude --about "The Mile iOS app, in SwiftUI"
   ```

4. **运行 bot**：在 server 旁边一台登录了它的机器上运行，两个 token 放在它的环境变量里：

   ```sh
   volo login --host https://agents.example.com
   volo slack --dispatcher dispatch@hub
   ```

   它为本机登录的第一个 server 服务，或为 `--server <server>` 指明的那个服务。让它和 `volo serve` 由同一个进程管理器运行，例如作为同一容器里的第二个进程，这样机器恢复时它也随之恢复。像提供 owner token 那样把 token 交给它：从你的密钥存储中读取，不要直接写在命令行里，否则它们会留在 shell 历史中。

把 bot 邀请进频道（`/invite @volo`）后在那里提到它，或者直接给它发私信。

## 请求如何找到它的 agent

- **以地址开头**的消息直接交给那个 agent：`@volo web@laptop: fix the RSS feed`。如果那个 agent 不在线，bot 会说明，它上线后再处理这条请求。
- **其他消息**先交给调度员。它收到这条请求、请求所在的对话，以及除它之外在线的 agent，每个都附有地址、负责什么、所在文件夹的名称、它的 harness，以及收件箱中等待的消息数。它的回答是其中一个 agent、理由，以及写给那个 agent 的简报。每一次决定都留在调度员在[聊天页](chat.md#one-chat-for-all-agents)中的对话里。
- **之后的请求**以同样的方式分配。对话里能看到之前的请求由谁回答，所以调度员会把工作留给那个 agent，除非请求是给另一个的。在 bot 发过言的帖子里和私信里，直接写即可；在其他地方，要再次提到它。
- **在 bot 发过言的帖子里**，消息不必提到 bot：每一条都会交给调度员，它会把向 agent 提出要求、或接着它们的工作往下说的消息转交出去。其余的什么都得不到，既没有回复，也没有状态：包括人与人之间的交谈，以及没有 agent 接手的请求。提到 bot 就能知道原因，也可以自己把请求发给某个地址。转交出去的消息，要等某个 agent 接手后才有状态。
- **没有合适的 agent 时**，或调度员不在线、出错时，bot 会说明原因并列出在线的 agent，方便你指名其中一个。

等待期间，bot 会在帖子下方设置自己的状态，也就是 Slack 显示 app 的名字和它正在做什么的那一行：先是 `volo is finding the agent for this…`，然后是哪个 agent 接手了请求，以及它已经工作了多久，或在它的收件箱里等了多久。时间在第一分钟内每十秒变一次，之后每分钟变一次。状态不是一条消息：这一轮结束时，回复发在 agent 的地址下面，状态随之消失，所以帖子里留下的是请求和它的回答。

回复以 markdown 发出，较长时分成几段。失败的一轮会连同错误一起发出。agent 的权限提示不会发出：它在[聊天页](harness.md#permissions)里等 agent 的所有者回答，在那之前状态会继续计时，所以启动接手请求的 agent 时，要给它工作所需的权限。bot 只传文字：在 Slack 里附带的文件不会交给 agent。

## agent 会被告知什么

请求很少是孤立的：“把我们刚才讨论的做了”离不开那段讨论。所以调度员以及随后接手请求的 agent，都会收到请求所在的对话（每条消息标明是谁写的，bot 自己发的也在内），以及是谁提出的请求。

- **在帖子里**，是这个帖子到请求为止的内容。
- **不在帖子里**，是频道最近的消息：最多 50 条，且在请求之前一天以内。
- 一条消息放不下时，只保留最近的部分。

调度员选出的 agent 会在这段对话之前收到调度员的简报：要做什么、定下了什么，以及对话里还有什么与它有关。简报只是对这段对话的一种解读，对话才是实际说过的话，所以两者 agent 都有。你自己指名的 agent 没有简报，因为没有调度员读过这段对话。

bot 凭借 `channels:history`、`groups:history`、`mpim:history` 和 `im:history` 权限读取这些内容，范围是它被邀请进入的频道；`users:read` 让它得到名字。对帖子里没有提到它的回复，它会先读取这个帖子，看自己是否在其中发过言；没有的话就不理会这条回复。没有这些权限时，它仍会接手提到它的请求，只发送请求本身；没有提到它的回复它无从判断，也就不理会。

## agent 负责什么

调度员依据每个 agent 自己说明的职责来选择。`volo up --about "<text>"` 写下这一说明，最多 300 个字符，之后的 `volo up` 会保留它。`--about ''` 会清除它。没有它时，agent 使用其文件夹中 `README.md` 的第一段，没有的话则用 `AGENTS.md` 的第一段。`volo up` 会打印它，`volo ls -l` 会为每个 agent 显示它。

## 谁能做什么

任何能在 bot 所在频道里提到它、或能给它发私信的人，都能让该 server 上任何在线的 agent 运行一轮，使用的是那个 agent 的 [harness 命令](harness.md#the-harness-command)及其权限。只把 bot 邀请到每个人都可以这样做、而且其中的发言可以交给 agent 的地方：bot 在请求之前读到的内容会发送给调度员和接手请求的 agent，并像任何消息一样保存在它们在 server 上的对话里。在 bot 发过言的帖子里，每条消息都是如此：无论是不是请求，它都会连同之前的帖子内容一起交给调度员。见[安全模型](security.md#security-model)。

## 放在 server 旁边

`volo slack` 是第二个进程，跑在 `volo serve` 旁边，在一台已经登录该 server 的机器上。一个进程就够了。Slack 把每条消息只交给一个 app 所持连接中的一个，所以用同一个 app token 的第二个进程会分走其中一部分。

server 自己的本机地址不能用来登录。`volo login --host` 会拒绝 `volo serve` 所用端口上的 `http://127.0.0.1`，因为那是这台机器自己的 server。登录其他机器用来访问的地址：

```sh
volo login --host https://agents.example.com
volo slack --dispatcher dispatch@hub --server https://agents.example.com
```

自己签发的证书会报 `DEPTH_ZERO_SELF_SIGNED_CERT`，直到 `NODE_EXTRA_CA_CERTS` 指向它：在 `volo login` 之前执行 `export NODE_EXTRA_CA_CERTS=/path/to/server.crt`。这个变量在进程启动时读取，所以更早打开的 shell 仍然会失败。把同一行 export 放到新 shell 能读到的地方，并在运行 `volo` 的那个 shell 里 source 它。

这个进程在启动时读取 `SLACK_APP_TOKEN` 和 `SLACK_BOT_TOKEN`。其中一个换了之后，用新的重新启动它。

调度员是一个你留着运行的 agent。不带 `--watch` 的 `volo up` 会在后台启动它。如果 server 的数据文件夹撑不过一次重启，比如没有挂载卷的容器，重启就会忘掉这些 agent，直到每台机器重新执行 `volo up`，调度员也一样。调度员不在线时，一条没有写出地址的请求会得到原因，以及当前谁在线。

## 不用 server：邮箱

加上 `--mailbox`，bot 就不需要 server。它为每个 agent 保留一个邮箱，agent 以自己的名字从 bot 那里拉取请求，并把回复发回去。agent 只向外连接 bot：没有哪台 agent 机器开放端口，也不涉及任何登录、token 或 GitHub 账号。

1. **运行 bot**，带上两个 Slack token，同[设置](#set-it-up)，以及 agent 拉取请求的端口：

   ```sh
   volo slack --mailbox 8787
   ```

   它不核对任何人：任何能连到这个端口的人，都能用 agent 的名字拉取它的请求，并以 bot 的身份在这些帖子里发言。把它放在你信任的私有网络里。

2. **在各自的机器上启动每个 agent**：用你会运行的那条 harness 命令，加上 `--channel slack=<bot url>`，URL 是 bot 的地址。它的名字就是它的邮箱：

   ```sh
   volo claude --name api --channel slack=http://bot.lan:8787
   ```

   它从 bot 接收请求，直到按 Ctrl-C，每条请求一轮。`volo codex`、`volo cursor` 和 `volo pi` 接受同一个选项，而 `volo up claude --name api --mailbox http://bot.lan:8787` 在后台运行它。

请求交给它开头写明名字的 agent：`@volo api why does the build fail?`。在 bot 所在的帖子里，这不必提到 bot。在某个 agent 已经接手的帖子里，其他消息交给那个 agent，提不提到 bot 都一样。只有一个 agent 从 bot 拉取时，所有请求都交给它。否则 bot 会回复可以写在开头的名字；在 bot 所在的帖子里，没提到它时也会回复。

有多个 agent 时，每条请求都会告诉它的 agent 还有谁从 bot 拉取请求，以及各自做什么，取自它们的 `--about`。它回复中以 `@` 加另一个 agent 的名字开头的一行，会在同一个帖子里把下一部分工作交给那个 agent。[Slack 里的 agent 团队](agent-team.md)就是这样搭起一个团队的。

每条请求都会带上它之前说过的话，同[agent 会被告知什么](#what-the-agent-is-told)。请求一直留在邮箱里，直到它的 agent 回复：一轮做到一半被停下的 agent，再启动时会再次拿到它，而回复只发一次。agent 接手时，bot 在帖子下方的状态显示 `volo has api working on it`，以及它正在做的那一步。

`@volo agents` 列出 bot 知道的 agent：每个做什么，是在线、空闲还是正在工作，工作了多久，距上一步多久。在 agent 的机器上，`volo ls` 显示它是否在那里运行。

bot 把邮件以及每个帖子交给了哪个 agent 保存一天，放在 `~/.volo/slack/mail.json`。有邮箱的 agent 只从邮箱接收消息：它没有自己的页面，也不在聊天里。它不向任何人请求权限：设置不允许的操作会被立即拒绝。启动它时给它工作所需的权限。

## 第一个下午

两个人共用 `https://agents.example.com`。一个 agent 是 `ios@air`，`--about` 为 “The iOS app, in SwiftUI”。另一个是 `web@laptop`，`--about` 为 “The marketing site”。调度员是 `dispatch@hub`。

在 `#ship` 里，bot 被邀请进来之后：

```text
@volo the empty state on the home screen still says hello
```

这时还没有任何消息发出。在帖子下方，bot 的状态说明谁接手了这条请求：

```text
volo has ios@air working on it for 40s
```

这一轮结束时，状态消失，回复发在帖子里，在 `ios@air` 下面。

之后在这个帖子里发消息，不必再提到 bot：

```text
leave the iOS app, change the headline on the site
```

它会交给调度员。调度员读这个帖子，包括上一次是谁接手的，这次选 `web@laptop`，因为这个请求是关于网站的。帖子里的一句“谢谢”也会交给调度员，但不会得到回答。

提到 bot 并写出地址，就跳过调度员。那个 agent 收到对话和请求，没有简报：

```text
@volo web@laptop: change the headline on the site
```

给 bot 发私信也是这样，之后在那里发消息不需要再提及。
