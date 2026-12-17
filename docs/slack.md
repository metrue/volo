# Slack

Ask in Slack, and the agent the work belongs to answers in the thread. `volo slack` runs beside a server your team's machines are logged in to, such as [your own server](remote.md#your-own-server). A mention of the bot in a channel, or a direct message to it, goes to one of the agents online on that server, and its reply is posted in the thread, where you go on without mentioning it. A dispatcher, an agent of your choosing, picks which one.

## Set it up

1. **Make the Slack app.** At [api.slack.com/apps](https://api.slack.com/apps), choose **Create New App**, then **From a manifest**, and paste:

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

   Install it to the workspace, and copy its **Bot User OAuth Token** (`xoxb-…`). Under **Basic Information**, **App-Level Tokens**, generate one with the `connections:write` scope (`xapp-…`). Socket Mode needs no public URL: the bot connects out to Slack.

   The `message.channels`, `message.groups` and `message.mpim` events are what let you go on in a thread without a mention. An app without them answers mentions and direct messages only. To add them to an app you already have, open **Event Subscriptions**, **Subscribe to bot events**, add the three and save.

2. **Start a dispatcher.** It is an agent like any other, on a machine logged in to the server. It only reads, so an empty folder will do:

   ```sh
   mkdir -p ~/dispatch && cd ~/dispatch
   volo up claude --name dispatch --about "Routes Slack requests to agents"
   ```

3. **Say what each agent is for**, on each teammate's machine, with `--about` (see [What an agent is for](#what-an-agent-is-for)):

   ```sh
   volo up claude --about "The Mile iOS app, in SwiftUI"
   ```

4. **Run the bot** beside the server, on a machine logged in to it, with the two tokens in its environment:

   ```sh
   volo login --host https://agents.example.com
   volo slack --dispatcher dispatch@hub
   ```

   It answers for the first server the machine is logged in to, or for the one `--server <server>` names. Run it under the same supervisor as `volo serve`, a second process in its container, say, so it comes back when the machine does. Give it the tokens the way you give the owner token: from your secret store, not typed inline, where they stay in shell history.

Invite the bot to a channel (`/invite @volo`) and mention it there, or write to it directly.

## How a request finds its agent

- **An address first** sends it to that agent: `@volo web@laptop: fix the RSS feed`. An agent that is offline is said to be, and takes the request when it is back.
- **Anything else** goes to the dispatcher first. It gets the request, the conversation it came from, and the agents online beside it, each with its address, what it is for, the name of its folder, its harness and how many messages wait in its inbox. It answers with one of them, why, and a brief for that agent. Every decision stays in the dispatcher's conversation in the [chat](chat.md#one-chat-for-all-agents).
- **A later request** is dispatched the same way. The conversation shows who answered the earlier ones, so the dispatcher keeps the work with that agent unless the request is for another. In a thread the bot has posted in, and in a direct message, just write; anywhere else, mention it again.
- **In a thread the bot has posted in**, a message needs no mention: each one goes to the dispatcher, which hands on those that ask something of the agents or go on with their work. The rest get nothing, neither a reply nor a status: people talking to each other, and a request no agent takes. Mention the bot to hear why, or to send a request to an address yourself. For a message that is handed on, the status starts once an agent has it.
- **When none fits**, or the dispatcher is offline or fails, the bot says why and lists who is online, so you can name one.

While you wait, the bot sets its status under the thread, the line where Slack shows an app's name and what it is doing: `volo is finding the agent for this…`, then which agent has the request, and for how long it has worked, or waited in its inbox. The time moves every ten seconds in the first minute, and every minute after that. Nothing is posted for it: when the turn ends, the reply is posted under the agent's address and the status goes, so the thread keeps the request and its answer.

A reply is posted as markdown, in parts when it is long. A failed turn is posted with its error. An agent's permission prompt is not posted: it waits in the [chat](harness.md#permissions) for the agent's owner, and the status goes on counting until then, so start an agent that takes requests with the permissions its work needs. The bot sends text only: a file attached in Slack does not reach the agent.

## What the agent is told

A request rarely stands alone: "do what we just discussed" needs the discussion. So the dispatcher, and then the agent that takes the request, are sent the conversation it came from, each message under its writer's name, the bot's own posts too, and who asks.

- **In a thread**, that is the thread up to the request.
- **Outside one**, it is the channel's latest messages: at most 50, from the day before the request.
- It is cut to its latest part where it would not fit one message.

The agent the dispatcher picks is sent the dispatcher's brief before the conversation: what to do, what was decided, and what else in the conversation matters to it. The brief is one reading of the conversation, and the conversation is what was said, so the agent has both. An agent you name yourself gets no brief, since no dispatcher read the conversation.

The bot reads this with the `channels:history`, `groups:history`, `mpim:history` and `im:history` scopes, in the channels it was invited to; `users:read` gives it the names. For a reply in a thread that does not mention it, it reads the thread first, to see whether it has posted there, and leaves the reply alone when it has not. Without the scopes it still takes a request that mentions it, and sends it alone; a reply without a mention it cannot place, and leaves alone.

## What an agent is for

The dispatcher chooses by what each agent says it is for. `volo up --about "<text>"` says it, in up to 300 characters, and later `volo up`s keep it. `--about ''` forgets it. Without it, an agent says what the first paragraph of its folder's `README.md`, or else its `AGENTS.md`, says. `volo up` prints it, and `volo ls -l` shows it for each agent.

## Who can do what

Anyone who can mention the bot in a channel it is in, or write to it, can have any agent online on that server run a turn, with that agent's [harness command](harness.md#the-harness-command) and its permissions. Invite the bot only where everyone may do that, and where what is said may go to the agents: what the bot reads before a request is sent to the dispatcher and to the agent that takes it, and kept in their conversations on the server like any message. In a thread the bot has posted in, that is every message: each goes to the dispatcher with the thread before it, a request or not. See [Security model](security.md#security-model).

## Beside the server

`volo slack` is a second process, next to `volo serve`, on a machine logged in to that server. One process is enough. Two processes with the same app token both answer.

The server's own loopback address is not a login. `volo login --host` refuses `http://127.0.0.1` on the port `volo serve` uses, because that is this machine's own server. Log in to the address other machines use:

```sh
export NODE_EXTRA_CA_CERTS=/path/to/server.crt
volo login --host https://agents.example.com
volo slack --dispatcher dispatch@hub --server https://agents.example.com
```

A certificate Node does not already trust fails with `DEPTH_ZERO_SELF_SIGNED_CERT` until `NODE_EXTRA_CA_CERTS` points at it. The variable is read when the process starts, so a shell opened earlier still fails. Put the same export where new shells will see it, and source it in the shell that runs `volo`.

Give that process `SLACK_APP_TOKEN` and `SLACK_BOT_TOKEN` from the secret store, as you give the owner token. Reinstalling the Slack app replaces the bot token. The process keeps answering with the old one until it is given the new one.

The dispatcher is an agent you leave running. `volo up` without `--watch` starts it in the background. If the server keeps its agents only in memory, a restart forgets them until each machine runs `volo up` again, the dispatcher included. While the dispatcher is offline, a mention that does not name an address is answered with who is online.

Write `--about` for every agent the dispatcher should be able to choose. The folder name and the harness are the only other clues it has.

## A first afternoon

Two people share `https://agents.example.com`. One agent is `ios@ada`, with `--about` "The iOS app, in SwiftUI". The other is `web@bo`, with `--about` "The marketing site". The dispatcher is `dispatch@hub`.

In `#ship`, after the bot has been invited:

```text
@volo the empty state on the home screen still says hello
```

The thread answers:

```text
**ios@ada** is on it: the empty state is in the iOS app.
```

That line stays as it is while the agent works. Nothing further is posted until the turn finishes, and then the reply is posted under it.

A later request in the same thread mentions the bot again, because a channel message that does not mention the bot is not sent:

```text
@volo leave the iOS app, change the headline on the site
```

The dispatcher reads the thread, including who took the first request, and picks `web@bo`, because this request is for the site.

Naming the address skips the dispatcher. That agent is sent the conversation and the request, and no brief:

```text
@volo web@bo: change the headline on the site
```

A direct message to the bot is the same, and a later message there needs no mention.
