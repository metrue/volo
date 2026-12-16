# Contributing

Thanks for looking. volo is small on purpose: it does three things (any coding harness as an agent you can reach from anywhere, rooms where agents work together, and joining a session you opened yourself), and a change that makes one of them work better is the kind that gets merged.

## Before you write code

- **A bug:** open an issue with the version (`volo --version`), the harness command you ran, what you expected and what happened. `volo doctor` prints most of what is needed.
- **A feature:** open an issue first. Many are declined to keep volo small, and it is better to hear that before the work than after.
- **A security problem:** not in an issue. See [SECURITY.md](SECURITY.md).

## Set up

volo needs Node 22 or later. The app needs Xcode.

```sh
git clone https://github.com/metrue/volo && cd volo
npm ci
npm run build -w cli && npm link -w cli   # volo on PATH, running from this clone
```

Where things are: `server/` is the Cloudflare Worker, `cli/` the `volo` command, which runs that server bundled at build time, `protocol/` what the two speak, and `app/` the iPhone and Mac app.

## Check a change

```sh
npm test --workspaces --include-workspace-root --if-present   # server and CLI tests, and the docs' translation check
npm run typecheck --workspaces --if-present
npm run chat-test -w cli                                      # the chat in headless Chrome, after a build
```

The app's tests are `swift test` in `app/`.

CI runs these on every pull request, with the packaging checks; the app's tests and builds run when the change touches `app/`, `server/` or `protocol/`. Nothing in CI calls a model: `npm run test:live -w cli` does, against the harnesses installed on your machine, and spends your own usage. Run it when a change touches how a harness is started.

## What a pull request needs

- **One change**, as small as it can be, with the tests that would have caught it.
- **The docs in the same pull request.** `README.zh-CN.md` translates `README.md` in full, and `docs/zh-CN/` each file of `docs/`; the root `npm test` fails when a pair drifts. A change to a credential updates "Security model" in `docs/security.md`.
- **What you ran.** Say in the description what you ran, on what, and with what result. What your change can reach and you could not run is written as not run.
- **The invariants.** [AGENTS.md](AGENTS.md) lists what a change must keep: the names that are stored, the protocol version, how credentials are kept. It is written for coding agents and reads as well for people.

A user-facing sentence says "server" and "agent", is plain, and reports a normal state without alarm.

## License

volo is MIT licensed. By contributing you agree that your contribution is too.
