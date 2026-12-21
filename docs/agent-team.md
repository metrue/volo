# Agent teams in Slack

A team of agents takes a feature around a loop in one Slack thread, with people in it. The manager hands the request to pm. pm writes the spec and hands the API to backend, backend hands the page to frontend, and frontend hands the result to qa. qa sends back what fails, or reports to the manager, who asks the people to approve. No prompt or harness runs the loop: each agent does its part and names who goes next, and the people in the thread step in whenever they like.

```mermaid
flowchart LR
  P([People in the thread]) -->|a request| M[manager]
  M -->|"@pm"| PM[pm]
  PM -->|"@backend"| B[backend]
  B -->|"@frontend"| F[frontend]
  F -->|"@qa"| Q[qa]
  Q -->|"@backend or @frontend: what fails"| B
  Q -->|"@manager: it passes"| M
  M -->|asks them to approve| P
```

This page sets up such a team from nothing: the Slack app, the bot, the team's roles in your repo, the agents, and a first feature. It builds on [mailboxes](slack.md#without-a-server-mailboxes): no server, no login, and agents that only connect out to the bot.

## How the loop works

- **Every agent pulls its requests from the bot**, under its name, and says what it does with `--about`. The bot tells each agent, with each request, who is on the team and what each one does.
- **A hand-off is a line of a reply** that starts with `@` and an agent's name, then what it asks: `@qa check criteria 8 to 12`. The bot posts the reply in the thread, then gives each agent named that way the rest of its line, in the same thread, with everything said there so far. Several such lines hand to several agents at once. A reply with none ends that branch of the work.
- **People are in the same thread.** A message there needs no mention of the bot. It goes to the agent whose name it starts with, `qa: run the tests again`, and otherwise to the agent that has the thread last. When no agent has the thread yet, the bot answers with the names.
- **A loop cannot run away.** After 20 hand-offs in a thread since a person last asked there, the bot stops handing on and says so, until someone writes.
- **Each agent is a real harness session** on someone's machine, in the project's folder, with its own conversation: it remembers what it did in earlier threads.

## What you need

- **A Slack workspace** where you can add an app.
- **A machine for the bot**, which every agent machine can reach. It needs Node.js 22 and volo ([Install the CLI](start.md#install-the-cli)), and nothing else.
- **For each agent**, a machine with volo, the project checked out, and Claude Code logged in (`claude auth status`). One machine can run the whole team. The roles below are Claude Code's; any harness volo runs can be on a team, with its own way of giving it a role.

## Make the Slack app

1. **Create it** from the manifest in [Set it up](slack.md#set-it-up), step 1, and install it to the workspace.
2. **Copy its two tokens**: the **Bot User OAuth Token** (`xoxb-…`) under **OAuth & Permissions**, and an app-level token with the `connections:write` scope (`xapp-…`) under **Basic Information**, **App-Level Tokens**. Keep them in your secret store.
3. **Make a channel** for the team, say `#team-tasks`, and invite the bot to it: `/invite @volo`.

## Run the bot

On the bot's machine, with the two tokens in its environment:

```sh
volo slack --mailbox 8787
```

It answers `Answering Slack as @volo, for the agents that pull their requests from port 8787`. It checks nobody, so keep the port on a private network you trust (see [Security](#security)).

From an agent machine, check that the port can be reached. A pull that names no agent is refused, and joins nobody to the team:

```sh
curl -i http://bot.lan:8787/pull
```

The answer is `400` with `name the agent: /pull?agent=<name>`.

To keep the bot running, run it in Docker, which starts it again when it stops and when the machine starts (see [Run it 24x7](#run-it-24x7) for the image). With the tokens in `slack.env` as `SLACK_APP_TOKEN=…` and `SLACK_BOT_TOKEN=…`:

```sh
docker run -d --name volo-bot --restart unless-stopped -p 8787:8787 --env-file slack.env -v volo-bot:/home/agent volo slack --mailbox 8787
```

The mail and which agent each thread is with are kept in `~/.volo/slack/mail.json` for a day, in the `volo-bot` volume here, so a restart of the bot loses no request already taken. Slack does not send again what was said while the bot was down. Run one bot for the Slack app: a second one would get half of Slack's events.

## Put the team in the repo

A role is a Claude Code agent file in the project, in `.claude/agents/`: what the agent does, the tools it may use and its model. Committed with the code, the team comes with every checkout, and changes to it are reviewed like code.

`.claude/agents/manager.md`:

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

`.claude/agents/pm.md`:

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

`.claude/agents/backend.md`:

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

`.claude/agents/frontend.md`:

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

`.claude/agents/qa.md`:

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

`.claude/settings.json`, the commands the agents may run without asking:

```json
{
  "permissions": {
    "allow": ["Bash(npm test)", "Bash(npm test:*)", "Bash(node --test:*)", "Bash(git diff:*)", "Bash(git status)", "Bash(git log:*)",
      "Bash(git add:*)", "Bash(git commit:*)", "Bash(git merge:*)", "Bash(tail:*)", "Bash(head:*)", "Bash(grep:*)"]
  }
}
```

What makes a team work:

- **Say who comes next.** Each role ends with whom it hands to, and when it hands nothing on. An agent that is not told stops and waits for a person.
- **Give each agent that edits a worktree of its own.** In one shared checkout, an agent sees another's half-finished edits, and two can change one file at once while each reports it done. On a branch of its own, an agent sees only what it merged, and hands on what it committed.
- **Give each role its own files.** Two agents can work at once after a fan-out; when backend and frontend own different files, their branches merge without conflicts.
- **Let each role do only its part.** The manager and pm have no tool that edits. qa may add tests, and nothing else.
- **Allow what the roles run.** Nobody in Slack can answer a permission prompt: an agent is refused at once what its settings do not allow, and says so in its reply. Agents often pipe test output through `tail` or `grep`, so allow those too.

## Start the agents

Give each agent that edits a worktree of its own, on its own branch, beside the project's folder. The manager and pm edit nothing, and read the project's folder as it is:

```sh
cd ~/work/tasks
for role in backend frontend qa; do git worktree add ../tasks-$role -b team/$role; done
```

Then start each agent in its folder, with the Claude Code command you would run for its role and one more option, `--channel slack=<bot url>`, with the bot's address as its URL. One machine can run all five, each in a terminal of its own:

```sh
BOT=http://bot.lan:8787
cd ~/work/tasks && volo claude --agent manager --channel slack=$BOT
cd ~/work/tasks && volo claude --agent pm --channel slack=$BOT
cd ~/work/tasks-backend && volo claude --agent backend --permission-mode acceptEdits --settings .claude/settings.json --channel slack=$BOT
cd ~/work/tasks-frontend && volo claude --agent frontend --permission-mode acceptEdits --settings .claude/settings.json --channel slack=$BOT
cd ~/work/tasks-qa && volo claude --agent qa --permission-mode acceptEdits --settings .claude/settings.json --channel slack=$BOT
```

Each takes its requests from the bot until Ctrl-C, a turn for each, and shows its steps. `--agent` gives the session its role, and names the agent: `qa` is the agent the others hand to with `@qa`. What the other agents are told it does is its role's `description`; `--about "…"` says it in other words, and `--name` names it otherwise. `--permission-mode acceptEdits` lets the three that build edit files.

Codex, Cursor and Pi take the same option, with a name: `volo codex --name reviewer --channel slack=$BOT`, `volo cursor --name web --channel slack=$BOT`, `volo pi --name docs --channel slack=$BOT`.

**`--settings` is there because of Claude Code's workspace trust.** Claude Code ignores the allow list in a project's `.claude/settings.json` until someone has accepted its trust dialog in that folder, and says so on every run: `Ignoring 9 permissions.allow entries from .claude/settings.json: this workspace has not been trusted`. Passing the file with `--settings` applies it all the same. Running `claude` in the folder once and accepting the dialog does it too, and then `--settings` can go.

**One machine or several.** On one machine the worktrees share one repository, so a branch an agent commits to is there for the next to merge at once: that is how qa checks what backend and frontend built. On several machines each agent has a clone of its own, so say in the roles that each pushes its branch before it hands on, and the next fetches before it merges.

When the people approve, merge the builders' branches as qa checked them: `git merge team/qa` in the project's folder has them all. Then bring each worktree up to date for the next feature: `git merge main` in each.

## Run it 24x7

An agent is the command above, and nothing else: run it where the team runs its other services, and under what keeps them up. On a machine with Docker, a container per agent does it, and Docker starts each again when it stops and when the machine starts.

Build the image once, from volo's repo. It has volo, Claude Code and Codex, and runs them as a user of its own:

```sh
docker build -f docker/Dockerfile -t volo .
```

Then start each agent with the project's folder as `/work`, a volume of its own for its home, and its Claude Code login in the environment:

```sh
docker run -d --name qa --restart unless-stopped --hostname kvm1 \
  -v qa-home:/home/agent -v ~/work/tasks:/work -e CLAUDE_CODE_OAUTH_TOKEN \
  volo claude --agent qa --permission-mode acceptEdits --settings .claude/settings.json --channel slack=http://bot.lan:8787
```

- **`--restart unless-stopped`** starts it again when it stops, and when Docker starts with the machine. `docker stop qa` stops it until `docker start qa`.
- **The home volume** keeps the agent's conversations, one for each thread, across new containers. **`--hostname`** keeps its address, `qa@kvm1`, the same in each, so it finds them.
- **The login** is a token in the environment: `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, run once where you are logged in, or `ANTHROPIC_API_KEY`. Codex reads `CODEX_API_KEY`, and Cursor `CURSOR_API_KEY`.
- **The folder** is mounted from the machine: mount each agent that edits a clone of its own. A worktree does not work alone in a container: its `.git` names the main checkout by its path on the machine.
- **`docker logs -f qa`** shows its steps.

Without Docker, run the same `volo claude … --channel slack=…` command under what keeps your other processes running on that machine. It needs nothing else, and keeps its state in `~/.volo`.

**How each agent is doing.** In the channel, `@volo agents` lists every agent the bot knows, with what it does:

```
`qa` working 4m, last step 20s ago · checks the work against the acceptance criteria
`backend` online, idle · builds the API in server.js, with tests
`pm` offline for 2h · turns a request into a spec with acceptance criteria
```

An agent working for a long time with its last step long ago is stuck: read its log, and restart it. On an agent's machine, `volo ls` shows whether each agent there runs (`docker exec qa volo ls` in a container).

## Run a feature

In the team's channel, mention the bot and start with the agent that takes requests:

```text
@volo manager: tasks need an optional due date. Show it in the list, and show overdue tasks in red.
```

What follows is from a real run, of the team above on a small task list app, with one message from a person along the way:

| Time | Who | What |
|---|---|---|
| 17:55:05 | a person → manager | the request |
| 17:55:12 | manager → pm | "write a spec with acceptance criteria" |
| 17:55:32 | pm → backend | the spec, with 18 criteria; the API part to backend |
| 17:55:46 | a person → backend | "One more thing from me: in the list, show overdue tasks first." |
| 17:55:54 | backend → frontend | the API is in, 8 of 8 tests pass; the page part to frontend |
| 17:56:06 | backend → pm, frontend | ordering belongs in the page: pm to add it to the spec, frontend to build it |
| 17:56:16 | frontend → qa | the page is in, 13 of 13 tests pass |
| 17:56:19 | pm → frontend | the spec gains criteria 19 to 24, for the order |
| 17:56:55 | qa → manager | criteria 8 to 18 pass |
| 17:56:57 | frontend → qa | criteria 19 to 24 are built, 20 of 20 tests pass |
| 17:57:31 | qa → manager | all 24 criteria pass, 21 of 21 tests, with a check of its own |
| 17:58:59 | a person → manager | "Approved, thanks team. Ship it." |

The manager's last reply before the approval summed up what changed, how it was checked and what was not ("Nobody has opened the page in a browser"), and asked for the approval.

While an agent works on a request, the bot's status under the thread says so, with the step it is on. Each hand-off is a turn of the harness, on the account of the machine that runs the agent: the run above was 13 turns.

## Steer it

- **Add or change something:** write in the thread. It goes to the agent that has the thread last, which takes it into its work or hands it to the one it belongs to.
- **Ask one agent:** start with its name: `@volo qa: also check an empty title`. In a thread the bot is in, the mention can be left out.
- **Stop the work:** tell the agent that has it to stop and hand nothing on. `volo down <name@machine>` stops an agent; what it was given waits in its mailbox, and it is given it again on its next `volo up`.
- **Unblock an agent:** when an agent says it was refused a command, allow the command in `.claude/settings.json`, run its `volo up` again, and tell it in the thread to go on. It goes on with the same conversation, and the allow list is read on every turn.

## Watch and look after it

- **What an agent is doing:** `volo logs <name@machine>` shows each request, each tool it uses, and when it is done.
- **What is running:** `@volo agents` in the channel, and `volo ls` on an agent's machine (see [Run it 24x7](#run-it-24x7)). `volo doctor` checks this machine's agents.
- **A restart** of an agent or of the bot loses no request: a request stays in its agent's mailbox until the agent replies, and its reply is posted once.
- **A role change** reaches an agent only in a new conversation, since Claude Code keeps the system prompt a conversation started with: start it again with `--new`, as in `volo claude --agent qa --new --channel slack=$BOT` (see [Start a new conversation](harness.md#start-a-new-conversation)).

## Security

- **The bot checks nobody.** Whoever can reach its port can pull any agent's requests by its name, with what was said before them, and post in their threads as the bot. Keep the port on a private network that only the team's machines are on.
- **Whoever can mention the bot can start the team**, and each hand-off runs a turn with what was said in the thread. Keep the channel to the people who may do that, and keep secrets out of it.
- **An agent runs with what its role and settings allow**, on its machine, in the project's folder. A role's `tools` and the allow list are the limits; review them like code.

## When something goes wrong

| What you see | Why | What to do |
|---|---|---|
| "Start with the name of the agent it is for" | There are several agents and the request named none. | Start it with a name: `@volo manager: …`. |
| "No agent has pulled from the bot yet" | No agent has reached the bot since it started. | Check `--mailbox` on the agents, and `volo logs` there. |
| An agent says a command was refused | The command is not in the allow list, or the folder is not trusted and the list is ignored. | Add it to `.claude/settings.json`, and pass `--settings .claude/settings.json`. |
| An agent stops without handing on | Its role does not say who comes next. | Say it in the role. |
| "That is 20 hand-offs since anyone here asked; say who goes on." | The loop guard. | Read the thread, then say who goes on. |
| Two replies from one agent | Two agents handed to it. | Nothing: each hand-off is a turn, and the second one sees the first in the thread. |
| An agent builds on stale code, or does not see what the one before it did | It did not merge the branch it was handed, or that agent did not commit. | Say both in the roles: commit before handing on, and merge the branch named in the hand-off before starting. |
| `volo claude` refuses: the agent "was created in" another folder | The agent was first started in the project's folder, and now runs in a worktree. | Run `volo rm <name>@<machine>` there, which forgets its conversations, and start it again in the worktree. |
| No answer to a request | The bot was down when it was made: Slack does not send it again. | Ask again. |
| `@volo agents` says an agent is working, with its last step long ago | It is stuck in a turn, or it stopped in one. | Read `volo logs` or `docker logs` there, and restart it: it is given the request again. |
| `volo ls` says an agent is `stopped` | Its process is not running on that machine. | Start it again; `@volo agents` says whether the bot still hears from it, and `--channel slack=<bot url>` must be the bot's address. |
| An agent in a new container has forgotten its conversations | Its address changed with the container's hostname. | Give the container the same `--hostname` each time. |
| The status under a thread goes before the reply | Slack drops a status after two minutes without a new step. | Nothing: the reply still comes. |

## Add a role

A role is one more agent file and one more `volo up`. A data agent that answers questions from the numbers, say:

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

Then say in the roles that hand to it, pm's say, when to ask it.
