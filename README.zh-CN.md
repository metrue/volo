<p align="center"><img src="logo.svg" width="96" height="96" alt="volo"></p>

<h1 align="center">volo</h1>

<p align="center"><b>一条命令启动一个 agent，在任何地方都能找到它。</b></p>

<p align="center"><a href="docs/zh-CN/README.md">文档</a> · <a href="https://volo.science/zh/">volo.science</a> · <a href="README.md">English</a></p>

volo 让你自己机器上的 coding agent 随时随地都能访问。像平常一样运行 Claude Code、Codex、Pi 或 Cursor CLI，一条命令就给它一个地址，比如 `app@laptop`。它继续运行在你的项目文件夹里，沿用你的登录和你的设置；你可以在浏览器、手机、另一个终端或任何脚本里给它发消息。

## 快速开始

需要 Node 22 或更高版本，系统为 macOS 或 Linux，并已安装且登录 `claude`、`codex`、`pi` 或 `cursor-agent` 中的一个。

```sh
curl -fsSL https://volo.science/install.sh | sh      # or: npm install -g @metrue/volo
volo login                                           # optional: reach your agents from anywhere through volo cloud
cd ~/code/app && volo up claude --name app
```

`volo up` 在后台启动 agent。它在这台机器上有一个本地地址；登录之后，还有一个在任何地方都能用的远程地址：

```text
$ volo ls app@laptop
app@laptop
  harness:         claude
  folder:          /Users/you/code/app
  status:          online, up 5s, 0 in inbox
  local:           online  http://localhost:8787/#app-laptop
  my.volo.science: online  https://my.volo.science/#app-laptop
```

在手机上打开远程链接就能和它聊天，也可以在终端或脚本里给它发消息。它的地址就像一个 API：`$AGENT_KEY` 是 agent 页面 URL 的最后一段，由它第一次 `volo up` 打印出来。

```sh
volo send app@laptop "Run the tests and summarise the failures"
curl -H "Authorization: Bearer $AGENT_KEY" -d '{"text":"Run the tests"}' https://my.volo.science/a/app-laptop
```

POST 的响应里有这条消息的 `statusUrl`；带上 `?wait=60` 对它 `GET`，就能拿到回复（[agent 及其页面](docs/zh-CN/chat.md#agents-and-their-pages)）。`volo down` 停止这个文件夹的 agent。

想要更多时：

```sh
volo room add web api site docs    # agents api, site and docs work together in the room web
volo claude                        # the session you are working in becomes an agent
```

或者交给你的 agent。把下面这句话粘贴到 Claude Code、Codex、Pi 或 Cursor CLI 里：

> 帮我设置 volo：阅读 https://volo.science/agents.md 并按它操作。

## 你会得到

- **每个 agent 都能随时随地访问。** 每个 agent 都有一个地址，你可以随时从浏览器、手机、终端或脚本找到它。它离线时发来的消息会在 inbox 里等着。
- **用你已经在用的 harness。** Claude Code、Codex、Pi 或 Cursor CLI，带上它自己的选项：`volo up 'claude --model opus'`。不用配置文件。
- **一个对话。** 每条消息都接着这个 agent 唯一的 session，跨设备、跨重启。
- **agent 一起工作。** 把几个 agent 放进一个房间，交给它们一个任务，并看到每个 agent 的每一步。
- **也能接入你正在用的 session。** `volo claude`、`volo pi` 或 `volo cursor` 照常在终端里运行 harness，手机发来的消息在它空闲时进入。
- **仍然由你掌握。** agent 运行在你的机器上，server 只传递消息。`volo up` 主动向外连接，不需要开放任何端口。本地使用无需账号；远程地址可以用 volo cloud，也可以自己运行 server。volo 本身不设置任何权限：这取决于 harness 以及你给它的选项。

## 文档

- [开始使用](docs/zh-CN/start.md)：两个地址、环境要求、安装、你的第一批 agent
- [远程地址](docs/zh-CN/remote.md)：volo cloud、你自己的 server、多台机器上的 agent
- [聊天页](docs/zh-CN/chat.md)：agent 页面、所有 agent 共用的聊天页、app、房间
- [命令](docs/zh-CN/commands.md)：每条命令及其作用
- [Channel](docs/zh-CN/channels.md)：用 `--channel` 为 agent 增加接收消息的途径，例如一个文件夹或你自己写的 channel
- [Slack](docs/zh-CN/slack.md)：在 Slack 里提出请求，负责这项工作的 agent 会回复
- [Slack 里的 agent 团队](docs/zh-CN/agent-team.md)：一组 agent 在同一个帖子里沿着循环把一个功能做完，人也在其中
- [harness 命令](docs/zh-CN/harness.md)：harness 选项、session、接入你自己的 session、权限、沙箱
- [安全与限制](docs/zh-CN/security.md)：每种凭证能访问什么，以及各项限制
- [架构](docs/zh-CN/architecture.md)：CLI、server 和 harness 如何配合

全部内容在同一页：[volo.science/zh/docs](https://volo.science/zh/docs/)。

## 参与贡献

[CONTRIBUTING.md](CONTRIBUTING.md) 说明如何构建 volo、检查变更并提交变更。安全问题请按 [SECURITY.md](SECURITY.md) 的说明报告。volo 采用 [MIT 许可](LICENSE)。
