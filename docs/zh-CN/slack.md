# Slack

在 Slack 里提出请求，负责这项工作的 agent 会在帖子里回复。`volo slack` 运行在你团队的机器所登录的 server 旁边，例如[你自己的 server](remote.md#your-own-server)。在频道里提到这个 bot，或直接给它发私信，消息就会交给该 server 上在线的某个 agent，它的回复会发在帖子里，之后在这个帖子里继续说就不必再提到它。由一个你选定的 agent，即调度员，来决定交给哪一个。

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

`volo slack` 是第二个进程，跑在 `volo serve` 旁边，在一台已经登录该 server 的机器上。一个进程就够了。两个进程用同一个 app token，就会各答一遍。

server 自己的本机地址不能用来登录。`volo login --host` 会拒绝 `volo serve` 所用端口上的 `http://127.0.0.1`，因为那是这台机器自己的 server。登录其他机器用来访问的地址：

```sh
export NODE_EXTRA_CA_CERTS=/path/to/server.crt
volo login --host https://agents.example.com
volo slack --dispatcher dispatch@hub --server https://agents.example.com
```

Node 尚未信任的证书会报 `DEPTH_ZERO_SELF_SIGNED_CERT`，直到 `NODE_EXTRA_CA_CERTS` 指向它。这个变量在进程启动时读取，所以更早打开的 shell 仍然会失败。把同一行 export 放到新 shell 能读到的地方，并在运行 `volo` 的那个 shell 里 source 它。

用存放密钥的地方把 `SLACK_APP_TOKEN` 和 `SLACK_BOT_TOKEN` 交给这个进程，和交给 owner token 的方式一样。重新安装 Slack app 会换掉 bot token。进程会一直用旧的 token 回答，直到你把新的交给它。

调度员是一个你留着运行的 agent。不带 `--watch` 的 `volo up` 会在后台启动它。如果 server 只把 agent 记在内存里，一次重启就会忘掉它们，直到每台机器重新执行 `volo up`，调度员也一样。调度员不在线时，一条没有写出地址的提及会得到当前谁在线。

给调度员应该能选中的每个 agent 写上 `--about`。除此之外，它只能看到文件夹名和 harness。

## 第一个下午

两个人共用 `https://agents.example.com`。一个 agent 是 `ios@ada`，`--about` 为 “The iOS app, in SwiftUI”。另一个是 `web@bo`，`--about` 为 “The marketing site”。调度员是 `dispatch@hub`。

在 `#ship` 里，bot 被邀请进来之后：

```text
@volo the empty state on the home screen still says hello
```

帖子里回复：

```text
**ios@ada** is on it: the empty state is in the iOS app.
```

agent 工作期间这一行保持不变。这一轮结束之前不会再发别的，结束后回复发在它下面。

同一帖子里的下一次请求要再次提到 bot，因为频道里没有提到 bot 的消息不会被发送：

```text
@volo leave the iOS app, change the headline on the site
```

调度员读这个帖子，包括上一次是谁接手的，这次选 `web@bo`，因为这个请求是关于网站的。

写出地址就跳过调度员。那个 agent 收到对话和请求，没有简报：

```text
@volo web@bo: change the headline on the site
```

给 bot 发私信也是这样，之后在那里发消息不需要再提及。
