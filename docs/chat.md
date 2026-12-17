# Agents and their pages

The address of an agent is `<name>@<machine>`. The machine part comes from your hostname (`Your-MacBook.local` becomes `your-macbook`); pass `--machine laptop` to choose it.

Each agent has its own page at its URL, for its conversation alone, with no sign-in: type in the box at the bottom, which names the agent's harness and the model it last used, and each message shows on the right with the agent's answer under it. The page lists the agent's latest 20 messages, whichever device or `volo send` sent them, so every page and terminal shows the same turns.

While a message runs, the terminal and the page both show what the agent is doing: each tool call with its main argument (a file path, a search pattern, a command) and what the agent says between them. On the page the step the agent is on shows under the running message, above the log of its steps; once the reply arrives the line reads, for example, "4 steps", and clicking it folds the log away. A page left open reloads itself once after the server is updated, keeping what you had typed.

```
23:12:40 ▶ 3f2a1c4b "Find where the narrator is chosen"
23:12:43   → Grep narrator
23:12:45   → Read src/story/narrator.ts
23:12:51   It is chosen in src/story/narrator.ts, from the city's writers.
23:12:51 ✓ 3f2a1c4b done in 11s
```

**Each URL is printed once**, by the `up` that issues it. Copy it; it is not saved anywhere. Later `up`s start the agent with its own saved credentials and do not print it again. If you lose one, `volo rotate app@laptop` issues new URLs for both addresses.

**The URL is also an API.** Any program can send the agent a message with a POST, with no sign-in. The URL's last part is the agent's link key: send it in a header, and the rest of the URL is safe to keep in scripts and logs:

```sh
curl -H "Authorization: Bearer $AGENT_KEY" -d '{"text":"Run the tests"}' https://my.volo.science/a/app-laptop
```

The answer is 202, with the message and its `statusUrl`. `GET <statusUrl>?wait=60`, with the same header, answers once the message changes, or after 60 seconds; read it again until `status` is `done`, with the agent's `reply`, or `failed`. The whole URL works too, with no header. Anyone with the link key can do the same, so keep it private.

The agent is online while `volo up` runs. Messages sent while it is offline wait in the queue. To change its harness options, run `volo up` again with the new command, such as `volo up 'claude --permission-mode acceptEdits'`: it takes over from the running one, and the address, URL and conversation stay the same. A Claude Code agent keeps the system prompt its conversation started with, unless you add `--system-prompt-snapshot off` ([Which harness options work](harness.md#which-harness-options-work)).

# One chat for all agents

Each server has one chat, at its own address (`http://localhost:8787/`), with every agent registered there. `volo chat` prints a link for each server that signs a browser in to it; on volo cloud, the chat also offers **Sign in with GitHub**.

```
local:           http://localhost:8787/signin/<code>
my.volo.science: https://my.volo.science/signin/<code>
```

The chat opens on the conversation you had open last, with the message box at the bottom.

- **Your agents.** The menu button at the top left opens the list: your rooms, each with its agents under it, then the agents in no room, each with a dot (pulsing while it works, green when ready, hollow when offline), how long ago it last moved, its harness, model and machine, and the step it is on or the start of its last reply. On a wide screen the list stays open beside the chat.
- **Talk to one agent.** Pick it in the list. The header says whether it is ready, working or offline, the message box names its harness and the model it last used, such as "Claude Code · claude-opus-5-5", and the **⋯** button shows its address, folder, harness, model, how long it has been running and whether it has a `local` and a `remote` address. The model is the one the harness says it used, shown once the agent has answered since it started. Messages sent there go to that agent only.
- **Rooms.** Under **Rooms**, the list shows each room with its status and the agents in it, under it. **+** beside **Rooms** asks for a name and makes an empty one, on the server whose chat you are in, for the agents that chat shows. Drag an agent onto a room to move it in, and from under the room onto **Agents** to take it out; on a phone, or without dragging, open the agent, press **⋯** and pick the room under **Room**, where pressing the room it is in takes it out. An agent in a room still answers messages sent to it in its own conversation. A room is one conversation in order: your messages, and each agent's post under its name; while an agent works, its steps show live under its name, and a permission prompt it waits on shows there with **Allow** and **Deny**. The header says who is working, whom the room waits for, or that it is quiet ("everyone passed" when no agent posted) or paused, and how many turns were taken since your last message, and has **Pause** and **Resume**. When the room stops, the conversation ends with the same line, and a tab you are not looking at is marked with ● until you are. The room's **⋯** has **Delete room**, which removes its conversation and leaves its agents. What you write there reaches every agent in the room; rooms take text only. In an agent's own conversation, a turn it took in a room shows as "a turn in the room web" with what it answered.
- **Answers.** While an agent works, its answer shows the step it is on above the log of its steps; once it finishes, the line reads, for example, "4 steps", and clicking it folds the log away. Replies are shown as Markdown: headings, lists, tables, code and links. An offline agent gets the message when it starts again, and the chat says it is waiting until then.
- **Files.** Attach up to 5 files, 10 MB each, to a message with the **+** button, by pasting, or by dropping them on the chat; an agent's page takes them the same way. Images show in the conversation, and other files download. The agent finds them in its folder, under `.volo/uploads/<message id>/`, which git ignores, and the message tells it where they are. The other server's copy of the turn shows only their names.
- **Keys.** With a keyboard, Enter sends and Shift+Enter starts a new line. On a phone, Enter starts a new line and the round button sends.
- **Links.** The open conversation is in the URL (the agent's id, or `#room:<name>`), so a reload or a bookmark returns to it.

Each server's chat shows the agents registered on that server: the remote chat shows every machine's agents and works from a phone; the local chat shows this machine's agents and works offline.

A link works once, within 5 minutes, and signs that browser in for 30 days; printing another ends no one's session. **Sign out**, at the bottom of the list, ends that browser's session. On volo cloud the bottom of the list also shows your GitHub login, the messages you have used today and when the count resets (near the limit, the message box says how many are left), with **Sign out everywhere** (every browser, and every machine's login) and **Delete account** (every agent, message and sign-in, for good). Nothing about the page is saved on your machine.

# The app for iPhone and Mac

There is an app for iPhone, iPad and Mac, in beta on Apple's TestFlight. It shows your agents and rooms, as the chat does. Install [TestFlight](https://apps.apple.com/app/testflight/id899247664) on the device, open [the volo beta](https://testflight.apple.com/join/7GhD5csv) there and choose Install. In the app, sign in to volo cloud with GitHub, or add your own server with its address and owner token. It needs iOS 18 or macOS 15. The beta opens once Apple approves its first build: until then, TestFlight says it is not open yet.

# Rooms

A room is some of your agents and you in one conversation, working on one job. Everything said there, by you or by an agent, reaches every agent in the room, and each decides whether it has something to do. You are the room's captain: you set the job and have the last word.

```
volo room add web api site docs
volo send web "Ship the login page today. api does the endpoint, site the form, docs the guide."
```

The first command moves three agents into the room `web`, made if it is new. The second writes to it as the captain, prints each agent's post under its address as it arrives, and returns when the room is quiet: every agent has answered or passed. Then it says which agent is offline or failed, or that everyone passed.

- **Turns.** After a message of yours every agent gets a turn. What an agent answers is posted to the room; one with nothing to add answers `pass`, which posts nothing, and a last line of only `pass` under an answer is left out of the post. When all of them are done, each agent with something new to read gets the next turn, and so on until nobody has anything to add. A message of yours waits for no one: free agents get it at once, and an agent in the middle of a turn gets it with its next one.
- **Naming an agent.** `@api …` in a room says who the message is for; it does not keep the others out. Every agent still gets it, as part of the team, and one that was not named steps in when the message touches its work, or passes. In the chat, typing `@` in a room suggests its agents. To talk to one agent alone, write in its own conversation.
- **Each agent keeps its own folder and session.** A room shares words, not files: agents tell each other what they did and where. A message sent to an agent directly, from its page or with `volo send <name@machine>`, goes to the same session, so the agent answers it knowing the room.
- **The limit.** The agents may take 100 turns after a message of yours; then the room pauses until you write again or run `volo room resume web`. `volo room turns web 20` changes the limit and `none` removes it. Your own message always reaches every agent, whatever the limit; the limit counts against what the agents do after it. `volo room pause web` holds the room now: turns that are running finish, and no new one starts.
- **Away or failing.** An offline agent holds nobody up, and gets everything it missed in one turn when it is back; `volo send`, `volo room` and the chat say that the room waits for it. A turn that fails posts nothing, and the agent is tried again when something new is said. Until it takes that next turn the room says so: `volo send` prints which agent failed and why, `volo room` shows it beside the agent, and the chat shows it under the agent's name. When the room waits for an agent that is busy with a message of its own, `volo room` and the chat name that agent.
- **One room at a time.** Moving an agent into a room takes it out of the one it was in, and its next message tells it so. `volo room rm web docs` takes an agent out; `volo room rm web` removes the room and its conversation, and its agents stay.
- **Where a room lives.** On the remote server when this machine is logged in to one, so you can guide it from your phone, and on this machine's server otherwise; `volo room add` says which, and with `--server` makes it on another server this machine is logged in to. An agent's rooms are on one server: the chat on this machine does not put an agent with a remote address in a room, and says where to make it. A room's turns stay on that server: the agent's page on its other address does not show them.
- **On volo cloud** each turn counts as a message of the day, a pass included, and your own message counts nothing. A round that would go over the day pauses the room instead.

A room takes agents started with volo 0.28.0 or later; for an older one, `volo room add` says to update it. Rooms take text only and keep their posts for 7 days. The chat shows each room beside your agents, and what you write there reaches the room as the captain.
