<p align="center"><img src="logo.svg" width="96" height="96" alt="volo"></p>

<h1 align="center">volo</h1>

<p align="center"><b>一条命令启动一个 agent，在任何地方都能找到它。</b></p>

<p align="center"><a href="docs/zh-CN/README.md">文档</a> · <a href="https://volo.science/zh/">volo.science</a> · <a href="README.md">English</a></p>

volo 给你已经在用的 coding agent（Claude Code、Codex、Pi 或 Cursor CLI）一个地址，比如 `mile@laptop`。它运行在你的项目文件夹里，沿用你的登录和你的设置；你可以在浏览器、手机或另一个终端里给它发消息。

## 你会得到

- **一条命令就是一个 agent。** 在项目文件夹里运行 `volo up claude` 就是全部设置，不用配置文件。
- **在任何地方都能找到它。** 聊天页在同一台机器的浏览器里打开，无需账号。登录 volo cloud，或自己运行 server，手机和其他电脑上打开的就是同一个聊天页。
- **一个对话。** 每条消息都接着这个 agent 唯一的 session，跨设备、跨重启。
- **agent 一起工作。** 把几个 agent 放进一个房间，交给它们一个任务，并看到每个 agent 的每一步。
- **也能接入你正在用的 session。** `volo claude` 或 `volo pi` 照常在终端里运行 harness，手机发来的消息在它空闲时进入。
- **仍然由你掌握。** agent 运行在你的机器上，server 只传递消息。`volo up` 主动向外连接，不需要开放任何端口。volo 本身不设置任何权限：这取决于 harness 以及你给它的选项。

## 快速开始

需要 Node 22 或更高版本，系统为 macOS 或 Linux，并已安装且登录 `claude`、`codex`、`pi` 或 `cursor-agent` 中的一个。

```sh
curl -fsSL https://volo.science/install.sh | sh      # or: npm install -g @metrue/volo
cd ~/code/mile && volo up claude --name mile
```

`volo up` 在后台启动 agent，并在浏览器中打开聊天页。在那里给它写消息，或者在终端里：

```sh
volo send mile@laptop "Run the tests and summarise the failures"
volo ls        # your agents, and whether each is online
volo down      # stop this folder's agent
```

想要更多时：

```sh
volo login                         # your agents on your phone, through volo cloud
volo room add web api site docs    # agents api, site and docs work together in the room web
volo claude                        # the session you are working in becomes an agent
```

或者交给你的 agent。把下面这句话粘贴到 Claude Code、Codex、Pi 或 Cursor CLI 里：

> 帮我设置 volo：阅读 https://volo.science/agents.md 并按它操作。

## 文档

| | |
|---|---|
| [开始使用](docs/zh-CN/start.md) | 两个地址、环境要求、安装、你的第一批 agent |
| [远程地址](docs/zh-CN/remote.md) | volo cloud、你自己的 server、多台机器上的 agent |
| [聊天页](docs/zh-CN/chat.md) | agent 页面、所有 agent 共用的聊天页、app、房间 |
| [命令](docs/zh-CN/commands.md) | 每条命令及其作用 |
| [harness 命令](docs/zh-CN/harness.md) | harness 选项、session、接入你自己的 session、权限、沙箱 |
| [安全与限制](docs/zh-CN/security.md) | 每种凭证能访问什么，以及各项限制 |
| [架构](docs/zh-CN/architecture.md) | CLI、server 和 harness 如何配合 |

全部内容在同一页：[volo.science/zh/docs](https://volo.science/zh/docs/)。

## 参与贡献

[CONTRIBUTING.md](CONTRIBUTING.md) 说明如何构建 volo、检查变更并提交变更。安全问题请按 [SECURITY.md](SECURITY.md) 的说明报告。volo 采用 [MIT 许可](LICENSE)。
