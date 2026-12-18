# 把一条消息送进已经打开的 Cursor 对话

volo 以 `cursor-agent --print` 运行 Cursor。那是一轮无界面的执行。进程在 `sessionEnd` 结束，不会运行 `stop` 钩子，所以这段文字不会出现在一个已经打开的对话里。

已经打开的对话只接收它自己启动的监听器送来的消息。

## 监听

在对话里运行 `/listen`。这条命令启动 `cli/cursor-listen/listen.mjs`。进程在自己的端口上绑定 `127.0.0.1` 和 `::1`，并打印 `listening http://127.0.0.1:<port>/messages`。另一个对话得到另一个端口。

`POST /messages` 需要 `~/.volo/cursor-listen/token` 里的 bearer token。正文是 `{"message":"who are you"}`，也可以是纯文本。进程只为自己保存这段文字，并打印 `CURSOR_INBOX <id>`。那一行里没有消息正文。响应是 `{"status":"accepted"}`。

```bash
curl -sS \
  -H "Authorization: Bearer $(cat ~/.volo/cursor-listen/token)" \
  -H "Content-Type: application/json" \
  -d '{"message":"who are you"}' \
  http://127.0.0.1:<port>/messages
```

对话监视这个进程。`CURSOR_INBOX` 这一行把它唤醒。对话不去回答这次唤醒。

## 下一条用户消息

这一轮结束时，`stop` 钩子把保存的文字作为 `followup_message` 返回。Cursor 把这个字符串提交为下一条用户消息。回答就是一次普通的回复。

```json
{ "followup_message": "who are you" }
```

钩子在交互式会话启动时加载。在 `.cursor/hooks.json` 出现之前启动的会话不会投递。把钩子指到 `cli/cursor-listen/hooks/stop.sh`。

```json
{
  "version": 1,
  "hooks": {
    "stop": [
      {
        "command": "cli/cursor-listen/hooks/stop.sh",
        "timeout": 10,
        "loop_limit": 20
      }
    ]
  }
}
```

## 行不通的做法

`--print` 从不调用 `stop`。共用一个端口会把消息排给已经退出的会话，另一个对话拿不走它。把这次唤醒说成「消息到了」会把文字放进助手的回复，而不是作为用户的消息放进对话。

参考实现是 `cli/cursor-listen/`。
