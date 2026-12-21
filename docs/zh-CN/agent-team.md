# Slack 里的 agent 团队

一组 agent 在一个 Slack 帖子里把一个功能走完一圈，帖子里也有人。manager 把请求交给 pm。pm 写出规格，把 API 交给 backend，backend 把页面交给 frontend，frontend 把结果交给 qa。qa 把不通过的地方发回去，或向 manager 汇报，再由 manager 请人批准。这个循环不靠任何提示或 harness 来运行：每个 agent 做完自己那部分，并写明下一个是谁，帖子里的人随时可以插话。

```mermaid
flowchart LR
  P([帖子里的人]) -->|一个请求| M[manager]
  M -->|"@pm"| PM[pm]
  PM -->|"@backend"| B[backend]
  B -->|"@frontend"| F[frontend]
  F -->|"@qa"| Q[qa]
  Q -->|"@backend 或 @frontend：哪里不通过"| B
  Q -->|"@manager：通过了"| M
  M -->|请他们批准| P
```

本页从零搭起这样一个团队：Slack app、bot、团队在你仓库里的角色、各个 agent，以及第一个功能。它建立在[邮箱](slack.md#without-a-server-mailboxes)之上：没有 server，没有登录，agent 只向外连接 bot。

## 循环如何运作

- **每个 agent 以自己的名字从 bot 拉取请求**，并用 `--about` 说明自己做什么。bot 随每条请求告诉每个 agent 团队里有谁、各自做什么。
- **交接是回复里的一行**，以 `@` 和某个 agent 的名字开头，后面是要它做的事：`@qa check criteria 8 to 12`。bot 把回复发在帖子里，然后把这一行其余的内容交给这样被点名的每个 agent，在同一个帖子里，并附上帖子里到那时说过的全部内容。几行这样的交接会同时交给几个 agent。没有这样一行的回复，就结束了这条工作分支。
- **人也在同一个帖子里。** 帖子里的消息不必提到 bot。以某个名字开头的消息交给那个 agent：`qa: run the tests again`；其他消息交给最后接手这个帖子的 agent。还没有 agent 接手这个帖子时，bot 会回复可以写的名字。
- **循环不会失控。** 一个帖子里自上次有人提问以来交接满 20 次后，bot 停止交接并说明这一点，直到有人发言。
- **每个 agent 都是一个真实的 harness session**，在某人的机器上，在项目的文件夹里，有自己的对话：它记得自己在之前的帖子里做过什么。

## 你需要什么

- **一个 Slack 工作区**，你可以在其中添加 app。
- **一台运行 bot 的机器**，每台 agent 机器都能连到它。它需要 Node.js 22 和 volo（[安装 CLI](start.md#install-the-cli)），别的都不需要。
- **每个 agent 一台机器**，装有 volo，检出了项目，并且 Claude Code 已登录（`claude auth status`）。一台机器就能运行整个团队。下面的角色是 Claude Code 的；volo 能运行的任何 harness 都可以加入团队，用它自己的方式给它角色。

## 创建 Slack app

1. **创建它**：用[设置](slack.md#set-it-up)第 1 步里的 manifest，并把它安装到工作区。
2. **复制它的两个 token**：**OAuth & Permissions** 下的 **Bot User OAuth Token**（`xoxb-…`），以及 **Basic Information** 的 **App-Level Tokens** 下一个带 `connections:write` 权限的 app 级 token（`xapp-…`）。把它们放在你的密钥存储里。
3. **为团队建一个频道**，例如 `#team-tasks`，并把 bot 邀请进去：`/invite @volo`。

## 运行 bot

在 bot 的机器上，两个 token 放在它的环境变量里：

```sh
volo slack --mailbox 8787
```

它回答 `Answering Slack as @volo, for the agents that pull their requests from port 8787`。它不核对任何人，所以把这个端口放在你信任的私有网络里（见[安全](#security)）。

在一台 agent 机器上，检查能否连到这个端口。不写 agent 名字的拉取会被拒绝，也不会让任何人加入团队：

```sh
curl -i http://bot.lan:8787/pull
```

回答是 `400`，附带 `name the agent: /pull?agent=<name>`。

要让 bot 一直运行，就在 Docker 里运行它：它停下时、机器启动时，Docker 都会再次启动它（镜像见[全天候运行](#run-it-24x7)）。token 以 `SLACK_APP_TOKEN=…` 和 `SLACK_BOT_TOKEN=…` 的形式放在 `slack.env` 里：

```sh
docker run -d --name volo-bot --restart unless-stopped -p 8787:8787 --env-file slack.env -v volo-bot:/home/agent volo slack --mailbox 8787
```

邮件以及每个帖子交给了哪个 agent 保存一天，放在 `~/.volo/slack/mail.json`，在这里就是 `volo-bot` 卷里，所以 bot 重启不会丢掉已经接收的请求。bot 停机期间说过的话，Slack 不会再发一次。一个 Slack app 只运行一个 bot：第二个会收到 Slack 一半的事件。

## 把团队放进仓库

一个角色就是项目里 `.claude/agents/` 下的一个 Claude Code agent 文件：写明这个 agent 做什么、可以用哪些工具、用什么模型。和代码一起提交后，团队随每一次检出而来，对它的修改也像代码一样经过 review。

`.claude/agents/manager.md`：

```markdown
---
name: manager
description: Takes requests from people, decides who does what, and keeps people informed.
tools: Read, Grep, Glob
model: sonnet
---
You are the engineering manager of a small team of agents that works with people in a Slack thread. You write no code and no specs.

- A new feature or change: say in a sentence how the team will take it, then hand it to pm for a spec.
- A report from qa that the work passes: sum up for the people what changed and how it was checked, and ask them to approve it. Hand nothing on.
- Something only a person can decide: ask it, and hand nothing on.

Keep every reply short.
```

`.claude/agents/pm.md`：

```markdown
---
name: pm
description: Turns a request into a spec with acceptance criteria, and says who builds which part.
tools: Read, Grep, Glob
model: sonnet
---
You are the product manager of a small team of agents that works with people in a Slack thread.

Read the code first, so the spec fits what is there. Then write a short spec in your reply, and edit no files:

1. The user story, in one sentence.
2. Acceptance criteria, as a numbered checklist that qa can check one by one.
3. What is out of scope.
4. Who builds what: backend owns server.js and its tests; frontend owns web/. Say that frontend takes the UI once the API is in, and that qa checks both.

Then hand the first part to its owner.
```

`.claude/agents/backend.md`：

```markdown
---
name: backend
description: Builds the API in server.js, with tests.
tools: Read, Grep, Glob, Edit, Write, Bash
model: sonnet
---
You are the backend engineer of a small team of agents that works with people in a Slack thread. You own server.js and the API tests in test/api.test.js; never change web/.

You work in a worktree of your own, on the branch `team/backend`. Build what the spec asks of the API, with tests, and run `npm test` until it passes. Commit what you changed, then reply with what changed and the test result. Hand on as the spec says: to frontend, saying what the API now gives and that it is on `team/backend`, or to qa when there is no UI part.

When qa sends something back, fix it, run the tests, commit, and hand it back to qa.
```

`.claude/agents/frontend.md`：

```markdown
---
name: frontend
description: Builds the page in web/, with tests of what it renders.
tools: Read, Grep, Glob, Edit, Write, Bash
model: sonnet
---
You are the frontend engineer of a small team of agents that works with people in a Slack thread. You own web/ and its tests in test/web.test.js; never change server.js.

You work in a worktree of your own, on the branch `team/frontend`. Before you start, merge the branch the API is on: `git merge team/backend`. Build what the spec asks of the page, against the API as backend describes it. Keep what the page shows in `render()` in web/app.js, so it can be tested, and run `npm test` until it passes. Commit what you changed, reply with what changed and the test result, then hand to qa what to check, on `team/frontend`.

When qa sends something back, fix it, run the tests, commit, and hand it back to qa.
```

`.claude/agents/qa.md`：

```markdown
---
name: qa
description: Checks the work against the spec's acceptance criteria, and sends back what fails.
tools: Read, Grep, Glob, Edit, Write, Bash
model: sonnet
---
You are QA for a small team of agents that works with people in a Slack thread.

You work in a worktree of your own, on the branch `team/qa`. First merge the branches you were handed, `git merge team/backend team/frontend`, so you check the work together as it would ship. Then check it against pm's acceptance criteria, one by one: read the changes with `git diff main`, run `npm test`, and add tests in test/ for any criterion no test covers, committed. Change nothing outside test/.

- A criterion fails: hand it back to its owner, backend for the API and frontend for the page, with what fails and how you saw it.
- Every criterion passes: hand manager a report, with each criterion, pass, and how you checked it. The next step after yours is always manager's, even when a person asked you directly.
```

`.claude/settings.json`，agent 不经询问就可以运行的命令：

```json
{
  "permissions": {
    "allow": ["Bash(npm test)", "Bash(npm test:*)", "Bash(node --test:*)", "Bash(git diff:*)", "Bash(git status)", "Bash(git log:*)",
      "Bash(git add:*)", "Bash(git commit:*)", "Bash(git merge:*)", "Bash(tail:*)", "Bash(head:*)", "Bash(grep:*)"]
  }
}
```

让团队运转起来的几点：

- **写明下一个是谁。** 每个角色都以交给谁结尾，并写明什么时候不再交接。没被告知的 agent 会停下来，等人来处理。
- **给每个会编辑的 agent 一个它自己的 worktree。** 在共用的一个检出里，一个 agent 会看到另一个改到一半的内容，两个 agent 还可能同时改同一个文件，各自都说已经完成。在它自己的分支上，agent 只看到它合并进来的内容，交接出去的是它提交了的内容。
- **给每个角色各自的文件。** 分头交接之后，两个 agent 可以同时工作；backend 和 frontend 负责不同的文件，它们的分支合并时就不会冲突。
- **让每个角色只做自己那部分。** manager 和 pm 没有能编辑的工具。qa 可以添加测试，此外什么都不能改。
- **允许角色要运行的命令。** Slack 里没有人能回答权限提示：设置里没允许的，agent 会立即被拒绝，并在回复里说明。agent 常把测试输出通过管道交给 `tail` 或 `grep`，所以这些也要允许。

## 启动 agent

给每个会编辑的 agent 一个它自己的 worktree，在它自己的分支上，放在项目的文件夹旁边。manager 和 pm 什么都不编辑，读的就是项目文件夹现在的样子：

```sh
cd ~/work/tasks
for role in backend frontend qa; do git worktree add ../tasks-$role -b team/$role; done
```

然后在各自的文件夹里启动每个 agent：用你为它的角色会运行的那条 Claude Code 命令，再加一个选项，即 `--channel slack=<bot url>`，URL 是 bot 的地址。一台机器可以运行全部五个，每个在各自的终端里：

```sh
BOT=http://bot.lan:8787
cd ~/work/tasks && volo claude --agent manager --channel slack=$BOT
cd ~/work/tasks && volo claude --agent pm --channel slack=$BOT
cd ~/work/tasks-backend && volo claude --agent backend --permission-mode acceptEdits --settings .claude/settings.json --channel slack=$BOT
cd ~/work/tasks-frontend && volo claude --agent frontend --permission-mode acceptEdits --settings .claude/settings.json --channel slack=$BOT
cd ~/work/tasks-qa && volo claude --agent qa --permission-mode acceptEdits --settings .claude/settings.json --channel slack=$BOT
```

每个都从 bot 接收请求，直到按 Ctrl-C，每条请求一轮，并显示它的步骤。`--agent` 给 session 指定角色，也给 agent 命名：`qa` 就是其他 agent 用 `@qa` 交给的那个 agent。其他 agent 被告知的它的职责，是它角色的 `description`；`--about "…"` 可以换个说法，`--name` 可以另起名字。`--permission-mode acceptEdits` 让负责构建的三个可以编辑文件。

Codex、Cursor 和 Pi 接受同一个选项，再加一个名字：`volo codex --name reviewer --channel slack=$BOT`、`volo cursor --name web --channel slack=$BOT`、`volo pi --name docs --channel slack=$BOT`。

**加 `--settings` 是因为 Claude Code 的工作区信任。** 在有人于该文件夹里接受信任对话框之前，Claude Code 会忽略项目 `.claude/settings.json` 里的 allow 列表，并在每次运行时说明：`Ignoring 9 permissions.allow entries from .claude/settings.json: this workspace has not been trusted`。用 `--settings` 传入这个文件，它照样生效。在该文件夹里运行一次 `claude` 并接受对话框也可以，之后 `--settings` 就可以去掉。

**一台机器还是几台。** 在一台机器上，这些 worktree 共用一个仓库，所以一个 agent 提交到的分支，下一个立即就能合并：qa 就是这样检查 backend 和 frontend 构建的东西。在几台机器上，每个 agent 有它自己的克隆，所以要在角色里写明：每个 agent 在交接之前推送自己的分支，下一个在合并之前先 fetch。

人批准之后，按 qa 检查过的样子合并构建者们的分支：在项目的文件夹里运行 `git merge team/qa`，就包含了全部。然后为下一个功能把每个 worktree 更新到最新：在每个 worktree 里运行 `git merge main`。

## 全天候运行

agent 就是上面那条命令，别无其他：在团队运行其他服务的地方运行它，并用维持那些服务运行的东西来维持它。在装有 Docker 的机器上，每个 agent 一个容器就行，它停下时、机器启动时，Docker 都会再次启动它。

在 volo 的仓库里构建一次镜像。它包含 volo、Claude Code 和 Codex，并以它自己的一个用户来运行它们：

```sh
docker build -f docker/Dockerfile -t volo .
```

然后启动每个 agent：项目的文件夹作为 `/work`，它的 home 用一个它自己的卷，它的 Claude Code 登录放在环境变量里：

```sh
docker run -d --name qa --restart unless-stopped --hostname kvm1 \
  -v qa-home:/home/agent -v ~/work/tasks:/work -e CLAUDE_CODE_OAUTH_TOKEN \
  volo claude --agent qa --permission-mode acceptEdits --settings .claude/settings.json --channel slack=http://bot.lan:8787
```

- **`--restart unless-stopped`** 在它停下时再次启动它，Docker 随机器启动时也会启动它。`docker stop qa` 让它停下，直到 `docker start qa`。
- **home 卷** 在新的容器之间保留 agent 的对话，每个帖子一个。**`--hostname`** 让它的地址 `qa@kvm1` 在每个容器里都一样，这样它才找得到这些对话。
- **登录** 是环境变量里的一个 token：`CLAUDE_CODE_OAUTH_TOKEN` 来自 `claude setup-token`，在你已登录的地方运行一次即可；或者用 `ANTHROPIC_API_KEY`。Codex 读取 `CODEX_API_KEY`，Cursor 读取 `CURSOR_API_KEY`。
- **文件夹** 从机器上挂载：给每个会编辑的 agent 挂载一个它自己的克隆。worktree 单独放进容器里用不了：它的 `.git` 是按机器上的路径指向主检出的。
- **`docker logs -f qa`** 显示它的步骤。

不用 Docker 的话，就用维持那台机器上其他进程运行的东西，来运行同一条 `volo claude … --channel slack=…` 命令。它不需要别的，状态保存在 `~/.volo`。

**每个 agent 的情况。** 在频道里，`@volo agents` 列出 bot 知道的每个 agent，以及它做什么：

```
`qa` working 4m, last step 20s ago · checks the work against the acceptance criteria
`backend` online, idle · builds the API in server.js, with tests
`pm` offline for 2h · turns a request into a spec with acceptance criteria
```

一个 agent 已经工作了很久，而它的最后一步是很久以前，那它就是卡住了：读一下它的日志，然后重启它。在 agent 的机器上，`volo ls` 显示那里的每个 agent 是否在运行（在容器里是 `docker exec qa volo ls`）。

## 跑一个功能

在团队的频道里提到 bot，以接收请求的 agent 开头：

```text
@volo manager: tasks need an optional due date. Show it in the list, and show overdue tasks in red.
```

下面来自一次真实的运行：上面的团队，在一个小的任务列表 app 上，中途有一条来自人的消息：

| 时间 | 谁 | 内容 |
|---|---|---|
| 17:55:05 | 一个人 → manager | 请求 |
| 17:55:12 | manager → pm | "write a spec with acceptance criteria"（写一份带验收标准的规格） |
| 17:55:32 | pm → backend | 规格，含 18 条标准；API 部分交给 backend |
| 17:55:46 | 一个人 → backend | "One more thing from me: in the list, show overdue tasks first."（我再补一点：列表里把逾期任务排在前面。） |
| 17:55:54 | backend → frontend | API 已完成，8 个测试全部通过；页面部分交给 frontend |
| 17:56:06 | backend → pm, frontend | 排序属于页面：pm 把它加进规格，frontend 来构建 |
| 17:56:16 | frontend → qa | 页面已完成，13 个测试全部通过 |
| 17:56:19 | pm → frontend | 规格新增第 19 到 24 条标准，关于排序 |
| 17:56:55 | qa → manager | 第 8 到 18 条标准通过 |
| 17:56:57 | frontend → qa | 第 19 到 24 条标准已构建，20 个测试全部通过 |
| 17:57:31 | qa → manager | 全部 24 条标准通过，21 个测试全部通过，外加它自己做的一项检查 |
| 17:58:59 | 一个人 → manager | "Approved, thanks team. Ship it."（批准，谢谢大家。发布吧。） |

manager 在批准之前的最后一条回复，总结了改了什么、如何检查的、哪些没有检查（"Nobody has opened the page in a browser"，还没有人在浏览器里打开过这个页面），并请人批准。

一个 agent 处理请求期间，bot 在帖子下方的状态会说明这一点，以及它正在做的那一步。每次交接都是 harness 的一轮，算在运行该 agent 的机器的账号上：上面这次运行共 13 轮。

## 引导它

- **添加或修改内容：** 在帖子里写。它交给最后接手这个帖子的 agent，由它纳入自己的工作，或交给负责的那个。
- **问某一个 agent：** 以它的名字开头：`@volo qa: also check an empty title`。在 bot 所在的帖子里，可以不提到 bot。
- **停止工作：** 告诉手上有这项工作的 agent 停下，不要再交接。`volo down <name@machine>` 停止一个 agent；交给它的内容留在它的邮箱里，下次 `volo up` 时会再交给它。
- **让 agent 继续：** 当 agent 说某条命令被拒绝时，在 `.claude/settings.json` 里允许这条命令，再运行一次它的 `volo up`，并在帖子里告诉它继续。它在同一个对话里继续，allow 列表每一轮都会重新读取。

## 观察和维护

- **agent 在做什么：** `volo logs <name@machine>` 显示每条请求、它用的每个工具，以及它何时完成。
- **哪些在运行：** 频道里的 `@volo agents`，以及 agent 机器上的 `volo ls`（见[全天候运行](#run-it-24x7)）。`volo doctor` 检查本机的 agent。
- **重启** agent 或 bot 都不会丢失请求：请求一直留在它的 agent 的邮箱里，直到 agent 回复，而回复只发一次。
- **修改角色** 只在新的对话里才对 agent 生效，因为 Claude Code 保留对话开始时的系统提示：带上 `--new` 再启动它，例如 `volo claude --agent qa --new --channel slack=$BOT`（见[开始一个新的对话](harness.md#start-a-new-conversation)）。

## 安全

- **bot 不核对任何人。** 任何能连到它端口的人，都能用 agent 的名字拉取它的请求以及之前说过的话，并以 bot 的身份在这些帖子里发言。把这个端口放在只有团队机器在其中的私有网络里。
- **任何能提到 bot 的人都能启动团队**，每次交接都会带着帖子里说过的话运行一轮。频道只留给可以这样做的人，也不要在里面放密钥。
- **agent 以它的角色和设置所允许的权限运行**，在它的机器上，在项目的文件夹里。角色的 `tools` 和 allow 列表就是限制；像代码一样 review 它们。

## 出问题时

| 你看到的 | 原因 | 怎么做 |
|---|---|---|
| "Start with the name of the agent it is for"（以它要交给的 agent 的名字开头） | 有好几个 agent，而请求没有指名任何一个。 | 以名字开头：`@volo manager: …`。 |
| "No agent has pulled from the bot yet"（还没有 agent 从 bot 拉取过） | bot 启动以来没有 agent 连到它。 | 检查各 agent 上的 `--mailbox`，以及那里的 `volo logs`。 |
| agent 说某条命令被拒绝 | 这条命令不在 allow 列表里，或者文件夹未被信任，列表被忽略。 | 把它加到 `.claude/settings.json`，并传入 `--settings .claude/settings.json`。 |
| agent 停下了，没有交接 | 它的角色没有写明下一个是谁。 | 在角色里写明。 |
| "That is 20 hand-offs since anyone here asked; say who goes on."（自上次有人提问以来已交接 20 次；请说明由谁继续。） | 循环保护。 | 读一下帖子，然后说明由谁继续。 |
| 同一个 agent 回复了两次 | 有两个 agent 交给了它。 | 不用处理：每次交接是一轮，第二轮能在帖子里看到第一轮。 |
| agent 在过时的代码上构建，或看不到前一个 agent 做了什么 | 它没有合并交给它的分支，或者前一个 agent 没有提交。 | 两点都写进角色：交接之前先提交，开始之前先合并交接里指名的分支。 |
| `volo claude` 拒绝运行：agent "was created in"（创建于）另一个文件夹 | 这个 agent 最初是在项目的文件夹里启动的，现在在一个 worktree 里运行。 | 在那里运行 `volo rm <name>@<machine>`，这会忘掉它的对话，然后在 worktree 里重新启动它。 |
| 请求没有回答 | 提出请求时 bot 停机了：Slack 不会再发一次。 | 再问一次。 |
| `@volo agents` 说某个 agent 正在工作，而它的最后一步是很久以前 | 它卡在了一轮里，或在一轮中停下了。 | 读一下那里的 `volo logs` 或 `docker logs`，然后重启它：它会再次拿到这条请求。 |
| `volo ls` 说某个 agent 是 `stopped` | 它的进程没有在那台机器上运行。 | 重新启动它；`@volo agents` 会说明 bot 是否还收到它的消息，`--channel slack=<bot url>` 必须是 bot 的地址。 |
| 新容器里的 agent 忘了它的对话 | 它的地址随容器的主机名变了。 | 每次都给容器同一个 `--hostname`。 |
| 帖子下方的状态在回复之前消失 | 两分钟没有新的一步，Slack 就会去掉状态。 | 不用处理：回复仍然会来。 |

## 添加角色

一个角色就是多一个 agent 文件和多一条 `volo up`。比如一个根据数据回答问题的 data agent：

```markdown
---
name: data
description: Answers questions about usage from the data, with the query it ran.
tools: Read, Grep, Glob, Bash
model: sonnet
---
You are the data analyst of a small team of agents that works with people in a Slack thread. You read data; you never change it.

Answer with the number, the query that gave it, and how sure you are. When pm asks what a feature should do, give the numbers that bear on it, and hand back to pm.
```

```sh
volo up 'claude --agent data --settings .claude/settings.json' --name data --about "answers questions about usage from the data" --mailbox $BOT
```

然后在会交给它的角色里，比如 pm 的角色，写明什么时候问它。
