# Channel

agent 的工作方式和人一样：消息从好几个地方来，它做每条消息要求的事，再按那个地方期望的方式，在消息来的地方回答。有的地方只需要知道消息已被接收，有的地方要看到进行中的每一步，有的地方要完整的回复。这样的每个地方都是一个 channel。你在哪里启动 agent，volo 就在哪里运行它，并从它的 channel 接收消息；channel 连到哪里、怎样回答，由 channel 自己决定。

## agent 和它的 channel

```
                 ┌─────────── volo up claude ───────────┐
 a server ──────▶│                                      │──▶ the chat: the steps, then the reply
 a folder ──────▶│  messages ─▶ one turn each ─▶ reply  │──▶ outbox/<message>.txt
 your channel ──▶│                                      │──▶ whatever it does with the reply
                 └──────────────────────────────────────┘
```

agent 一次处理一条消息，最早的先处理，不管它来自哪个 channel，都在它唯一的那个对话里运行。来自一个 channel 的一轮，会被复制到每个保存 agent 各轮的 channel，比如它的 server，所以聊天里能看到全部的轮次。

## 为 agent 选择 channel

`--channel <name>[=<value>]` 给 agent 一个 channel。可以给多次，也可以用逗号一次写几个；channel 的 `=` 后面是它自己的设置，比如一个文件夹或一个 URL：

```sh
volo up claude --channel ./folder.mjs=mail
volo up claude --channel volo --channel ./folder.mjs=mail
volo up claude --channel volo=volo.example.com,./folder.mjs=mail
```

- `volo` 是 agent 的 server：本地 server，以及本机已登录的 server，和完全不给 `--channel` 时一样（[远程地址](remote.md#remote-addresses)）。`volo=<server>` 就是 `--server <server>`。
- 带斜杠的名字是 channel 模块的路径，从 agent 的文件夹算起。
- 其他名字是 npm 包 `volo-channel-<name>`，安装在 agent 的文件夹或它上层的某个文件夹里。

channel 的值会随 agent 一起保存，并由 `volo ls` 显示，所以 token 之类的机密请放在环境变量里，由 channel 自己读取。

只在 channel 上、没有 `volo` 的 agent 不在任何 server 上：本地 server 不会为它启动。它在本机运行时，`volo ls` 显示它为 `online`，不再运行后显示 `stopped`；`volo rm` 在本机删除它。如果它的 channel 都不显示权限提示，它的 harness 会自行拒绝其设置不允许的操作（[权限](harness.md#permissions)）。

## channel 做什么

channel 模块的默认导出是一个函数。agent 启动时，volo 调用它一次，传入 channel 的值和 agent，得到 channel：

```ts
type Channel = {
  name: string
  listen(on: { onAnswer(): void; onVerdict(id: string, allow: boolean): void }): {
    next(): Promise<Message>                                 // waits for the next message
    progress(id: string, lines: string[]): Promise<void>     // the turn's steps, at most one call a second
    note(text: string | null): void                          // why the agent takes no message now, or null
    asks(asks: Ask[]): void                                  // the permission prompts its turn waits on
    replaced: AbortSignal                                    // another worker took the agent over here
    close(): void
  }
  reply(id: string, body: { reply: string; exitCode: number | null; error?: string }): Promise<void>
  prompts?: true                                             // it shows prompts and answers them with onVerdict
}
```

- `next` 返回 `{ id, text, status: 'queued', createdAt }`。只有 agent 空闲时才会再次调用它，所以 channel 自己保存还没交出的消息。如果消息来的地方需要确认，就在这里、在消息被接收时确认。
- `onAnswer` 表示远端有了回应，于是 agent 被视为已就绪。channel 每次收到远端的消息都调用它。
- 抛出异常的 `reply` 会被重试，每次等待更久。一条消息的回复是 agent 为它发出的全部内容，所以由 `reply` 决定送回什么：全部、一段摘要，或者一个已完成的标记。

## 编写一个 channel

这个 channel 接收放进 `<folder>/inbox` 的每个 `.txt` 文件，把它移到 `<folder>/taken` 作为确认，把步骤写到 `<folder>/outbox/<name>.log`，把回复写到 `<folder>/outbox/<name>.txt`：

```js
// folder.mjs
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export default ({ value = 'mail', agent }) => {
  const root = resolve(agent.cwd, value), dir = (d) => { mkdirSync(join(root, d), { recursive: true }); return join(root, d) }
  const inbox = dir('inbox'), taken = dir('taken'), outbox = dir('outbox')
  return {
    name: 'folder',
    listen: ({ onAnswer }) => {
      let closed = false
      return {
        replaced: new AbortController().signal,
        async next() {
          while (!closed) {
            onAnswer()
            const [file] = readdirSync(inbox).filter((f) => f.endsWith('.txt')).sort()
            if (file) {
              const text = readFileSync(join(inbox, file), 'utf8')
              renameSync(join(inbox, file), join(taken, file))
              return { id: file.slice(0, -4), text, status: 'queued', createdAt: Date.now() }
            }
            await new Promise((r) => setTimeout(r, 1000))
          }
          return new Promise(() => {})
        },
        async progress(id, lines) { appendFileSync(join(outbox, `${id}.log`), lines.map((l) => `${l}\n`).join('')) },
        note() {},
        asks() {},
        close() { closed = true },
      }
    },
    async reply(id, body) { writeFileSync(join(outbox, `${id}.txt`), body.error ? `failed: ${body.error}\n` : body.reply) },
  }
}
```

用它运行一个 agent，把文件放进它的 inbox 就是给它派活：

```sh
volo up claude --channel ./folder.mjs=mail --watch
echo "What does this folder hold?" > mail/inbox/first.txt
cat mail/outbox/first.txt
```

## 分享一个 channel

把模块发布为 npm 包 `volo-channel-<name>`，以那个函数作为默认导出；安装在 agent 的文件夹里之后，agent 用 `--channel <name>` 就能使用它：

```sh
npm install volo-channel-folder
volo up claude --channel folder=mail
```

channel 运行在 agent 的 worker 里，拥有 worker 对这台机器的访问权限。只安装你信任的 channel，就像对待你运行的任何程序一样。
