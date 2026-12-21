# Channels

An agent works like a person: messages reach it from several places, it does the work each one asks for, and it answers where the message came from, in the way that place expects. Some places only need to know the message was taken, some show the steps as they happen, some want the whole reply. Each of those places is a channel. volo runs the agent wherever you start it and takes its messages from its channels; what a channel connects to, and how it answers, is up to the channel.

## The agent and its channels

```
                 ┌─────────── volo up claude ───────────┐
 a server ──────▶│                                      │──▶ the chat: the steps, then the reply
 a folder ──────▶│  messages ─▶ one turn each ─▶ reply  │──▶ outbox/<message>.txt
 your channel ──▶│                                      │──▶ whatever it does with the reply
                 └──────────────────────────────────────┘
```

The agent takes one message at a time, the oldest first, whichever channel it came from, and runs it in its one conversation. A turn from one channel is copied to each channel that keeps the agent's turns, such as its servers, so the chat shows all of them.

## Choose an agent's channels

`--channel <name>[=<value>]` gives an agent a channel. Give it more than once, or name several at once with commas; what follows a channel's `=` is its own setting, such as a folder or a URL:

```sh
volo up claude --channel ./folder.mjs=mail
volo up claude --channel volo --channel ./folder.mjs=mail
volo up claude --channel volo=volo.example.com,./folder.mjs=mail
```

- `volo` is the agent's servers: the local one and the ones this machine is logged in to, as with no `--channel` at all ([Remote addresses](remote.md#remote-addresses)). `volo=<server>` is `--server <server>`.
- A name with a slash is a channel module's path, from the agent's folder.
- Any other name is the npm package `volo-channel-<name>`, installed in the agent's folder or a folder above it.

A channel's value is saved with the agent and shown by `volo ls`, so keep secrets such as tokens in the environment, where the channel reads them.

An agent on channels alone, with no `volo`, is on no server: the local server does not start for it. `volo ls` shows it `online` while it runs on this machine and `stopped` once it does not, and `volo rm` deletes it here. When none of its channels shows permission prompts, its harness refuses what its settings do not allow ([Permissions](harness.md#permissions)).

## What a channel does

A channel module's default export is a function. volo calls it once when the agent starts, with the channel's value and the agent, and gets the channel back:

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

- `next` resolves with `{ id, text, status: 'queued', createdAt }`. It is asked again only once the agent is free, so a channel holds the messages it has not given yet. Acknowledge a message here, when it is taken, if the place it came from wants that.
- `onAnswer` says the far end answered, so the agent counts as ready. Call it whenever the channel hears from it.
- A `reply` that throws is retried, with a longer wait each time. A message's reply is all the agent sends for it, so `reply` decides what goes back: all of it, a summary, or a mark that it is done.

## Write a channel

This one takes each `.txt` file put in `<folder>/inbox`, moves it to `<folder>/taken` as its acknowledgement, writes the steps to `<folder>/outbox/<name>.log` and the reply to `<folder>/outbox/<name>.txt`:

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

Run an agent on it, and give it work by putting a file in its inbox:

```sh
volo up claude --channel ./folder.mjs=mail --watch
echo "What does this folder hold?" > mail/inbox/first.txt
cat mail/outbox/first.txt
```

## Share a channel

Publish the module as the npm package `volo-channel-<name>`, with the function as its default export, and an agent takes it with `--channel <name>` once it is installed in the agent's folder:

```sh
npm install volo-channel-folder
volo up claude --channel folder=mail
```

A channel runs in the agent's worker, with the worker's access to the machine. Install only channels you trust, as you would any program you run.
