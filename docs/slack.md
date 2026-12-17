# Slack

Ask in Slack, and the agent the work belongs to answers in the thread. `volo slack` runs beside a server your team's machines are logged in to, such as [your own server](remote.md#your-own-server). A mention of the bot in a channel, or a direct message to it, goes to one of the agents online on that server, and its reply is posted in the thread. A dispatcher, an agent of your choosing, picks which one.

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
         - im:history
   settings:
     event_subscriptions:
       bot_events:
         - app_mention
         - message.im
     socket_mode_enabled: true
   ```

   Install it to the workspace, and copy its **Bot User OAuth Token** (`xoxb-…`). Under **Basic Information**, **App-Level Tokens**, generate one with the `connections:write` scope (`xapp-…`). Socket Mode needs no public URL: the bot connects out to Slack.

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
- **A request in a thread** goes to the agent already answering in it, so a conversation stays in one session. In a channel the bot sees only the messages that mention it, so mention it again in the thread; in a direct message, reply in the thread. The bot keeps this while it runs; after a restart, the next request in a thread is routed again.
- **Anything else** goes to the dispatcher first. It gets the request and the agents online beside it, each with its address, what it is for, the name of its folder, its harness and how many messages wait in its inbox, and answers with one of them and why. The bot posts who took the request and why, then the reply. Every decision stays in the dispatcher's conversation in the [chat](chat.md#one-chat-for-all-agents).
- **When none fits**, or the dispatcher is offline or fails, the bot says why and lists who is online, so you can name one.

A reply is posted as markdown, in parts when it is long. A failed turn is posted with its error. The bot sends text only: a file attached in Slack does not reach the agent.

## What an agent is for

The dispatcher chooses by what each agent says it is for. `volo up --about "<text>"` says it, in up to 300 characters, and later `volo up`s keep it. `--about ''` forgets it. Without it, an agent says what the first paragraph of its folder's `README.md`, or else its `AGENTS.md`, says. `volo up` prints it, and `volo ls -l` shows it for each agent.

## Who can do what

Anyone who can mention the bot in a channel it is in, or write to it, can have any agent online on that server run a turn, with that agent's [harness command](harness.md#the-harness-command) and its permissions. Invite the bot only where everyone may do that. See [Security model](security.md#security-model).
