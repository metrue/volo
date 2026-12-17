# agent 及其页面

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

**每个 URL 只打印一次**，由签发它的那次 `up` 打印。请复制下来；它不会保存在任何地方。之后的 `up` 会用 agent 自己保存的凭据启动它，不会再次打印。如果丢失了某个 URL，`volo rotate app@laptop` 会为两个地址签发新的 URL。

**URL 也是一个 API。** 任何程序都可以用 POST 给 agent 发消息，无需登录。URL 的最后一段是 agent 的 link key：把它放在请求头里，URL 的其余部分就可以放心地写进脚本和日志：

```sh
curl -H "Authorization: Bearer $AGENT_KEY" -d '{"text":"Run the tests"}' https://my.volo.science/a/app-laptop
```

返回 202，带有这条消息及其 `statusUrl`。带上同样的请求头 `GET <statusUrl>?wait=60`，它在消息有变化时返回，最多等 60 秒；反复读取，直到 `status` 为 `done`（带有 agent 的 `reply`）或 `failed`。完整的 URL 不带请求头也能用。任何持有该 link key 的人都能这样做，所以请勿公开它。

`volo up` 运行期间，agent 处于在线状态。agent 离线时发送的消息会排队等待。要更改它的 harness 选项，用新命令再运行一次 `volo up`，例如 `volo up 'claude --permission-mode acceptEdits'`：它会接替正在运行的那个，地址、URL 和对话保持不变。Claude Code agent 会保留对话开始时的 system prompt，除非你加上 `--system-prompt-snapshot off`（见[哪些 harness 选项可用](harness.md#which-harness-options-work)）。

# 所有 agent 共用一个聊天页

每个 server 都有一个聊天页，就在它自己的地址上（`http://localhost:8787/`），显示在那里注册的所有 agent。`volo chat` 为每个 server 打印一个让浏览器登录该聊天页的链接；在 volo cloud 上，聊天页还提供 **Sign in with GitHub**。

```
local:           http://localhost:8787/signin/<code>
my.volo.science: https://my.volo.science/signin/<code>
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

# iPhone 和 Mac app

iPhone、iPad 和 Mac 上有一个 app，目前在 Apple 的 TestFlight 上公测。它和聊天页一样，显示你的 agent 和房间。在设备上安装 [TestFlight](https://apps.apple.com/app/testflight/id899247664)，在这台设备上打开 [volo 测试版](https://testflight.apple.com/join/7GhD5csv)，点“安装”。在 app 里用 GitHub 登录 volo cloud，或者填入你自己的 server 的地址和 owner token。需要 iOS 18 或 macOS 15。Apple 批准第一个版本后，测试版才会开放：在那之前，TestFlight 会提示测试尚未开放。

# 房间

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
- **房间在哪里。** 本机登录了远程 server 时在远程 server 上，这样你可以在手机上指挥它；否则在本机的 server 上；`volo room add` 会说明是哪一个，加上 `--server` 则建在本机已登录的另一个 server 上。一个 agent 的房间只在一个 server 上：本机的聊天页不会把有远程地址的 agent 放进房间，并会说明该在哪里建。房间的轮次只留在那个 server 上：agent 另一个地址的页面不显示它们。
- **在 volo cloud 上**，每一轮都算当天的一条消息，跳过也算，你自己的消息不计。会超出当天额度的一个回合不会开始，房间改为暂停。

房间接受用 volo 0.28.0 或更新版本启动的 agent；对更旧的，`volo room add` 会提示更新。房间目前只接受文字，发言保留 7 天。聊天页把每个房间列在你的 agent 旁边，你在那里写的内容会以队长的身份发到房间。
