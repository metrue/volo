# AGENTS.md

volo gives a coding agent an address. This is the short version for coding agents working in this repository. [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose a change.

## Layout

- `server/`: the server, a Cloudflare Worker. `volo serve` and the local server run it.
- `cli/`: the `volo` command, for Node 22 or later. It bundles the server at build time.
- `protocol/`: what the two speak: types, limits, name rules and the protocol version. It imports nothing outside itself.
- `app/`: the iPhone and Mac app, a Swift package.
- `docs/`: the user docs, translated in `docs/zh-CN/`.

## Commands

```sh
npm ci
npm run build -w cli        # writes cli/dist, with the server bundled in
npm test --workspaces --include-workspace-root --if-present
npm run typecheck --workspaces --if-present
npm run chat-test -w cli    # the chat in headless Chrome, after the build
```

The app's tests are `swift test` in `app/`. `npm run test:live -w cli` runs real turns against the harnesses installed on your machine and spends your own usage; CI does not run it.

## Rules

- Every change is a pull request, as small as it can be, with its tests.
- Docs move with the code. `README.zh-CN.md` and `docs/zh-CN/` translate the English files in full, and the root `npm test` fails when a pair drifts. The README stays a short front page; anything longer goes in `docs/`.
- A change to what users can do updates [journeys.md](journeys.md). A change to a credential updates [credentials.md](credentials.md).
- What is stored or sent keeps the server's old name, `relay`: `~/.volo/relay/`, the `relay` field in the config and in agent files, `VOLO_RELAY_PORT`, the Worker name `volo-relay`. Renaming one needs a migration.
- The CLI does not use a server whose `PROTOCOL` (`protocol/version.ts`) differs from its own. Limits live in `protocol/limits.ts`.
- Credentials are random, stored only as hashes and compared in constant time. An agent's URL is never written to disk.
- volo sets no permissions and no sandbox. The harness command is the user's.
- No `console.log` in `server/src`, and nothing logs request data.
- A sentence a user reads says "server" and "agent", is plain, and reports a normal state without alarm.
