# Credentials

What each credential on a server reaches, and how it is issued, kept and ended. `docs/security.md` ("Security model") tells users the same; this file is the whole of it, for anyone changing `server/`. The Workers' own secrets (GitHub, Creem, Apple, Cloudflare) are in `operations.md`.

## By reach

Narrowest first.

| Credential | Belongs to | Reaches | Sent as |
|---|---|---|---|
| Link key | One agent, on one server | That agent: send it messages, and read its messages, files, progress logs and replies of the last 7 days, without stderr | The end of the agent's URL, `/a/<id>/<key>`, or `Authorization: Bearer <key>` to `/a/<id>` |
| Agent token | One agent's worker, on one server | Take that agent's messages, post its progress and replies, copy its turns, fetch its files | The WebSocket subprotocol `bearer.<token>` on `/agents/<id>/connect`; `Authorization: Bearer` on the other worker routes |
| Sign-in code | One browser, once | Nothing but a chat session | `GET /signin/<code>` |
| Chat session | One browser | Every agent on the server as its link key would, together; also their permission prompts, rooms and, on volo cloud, the account: its use, Pro, Sign out everywhere and deleting it | The HttpOnly cookie `volo` |
| Login | One machine or app, on volo cloud | The account: everything a session reaches, and registering, rotating and removing agents, and issuing sign-in codes | `Authorization: Bearer` |
| Owner token | A single-owner server: the local one, one `volo serve` runs, demo.volo.science | Everything on that server, as a login does on volo cloud | `Authorization: Bearer` |

The two that leak most easily reach least: a link key is copied into pages, scripts and chats; an agent token only lives in `~/.volo`. The two that reach most, a login and an owner token, are never put in a URL.

## Each credential

### Link key

- **Issued** when an agent registers on a server (its first `up` there), and by `volo rotate`, which replaces it on both servers. That command prints the URL once; volo keeps no copy.
- **Kept** as a hash in the agent's object (`linkHash`).
- **Ended** by `volo rotate`, `volo rm`, and deleting the account.
- **Path or header.** The page and its live socket keep it in the path, since a browser cannot set headers on a WebSocket. A script can send it in the header instead, which keeps it out of the URLs it runs and logs; each `statusUrl` then leaves it out too. A key in both places is a 404.
- Its sends count against the owner's plan, as any send does.

### Agent token

- **Issued** at registration. Every `up` boots with it and gets a new one, saved in `~/.volo/agents/<id>.json` (mode 0600).
- **Kept** as a hash in the agent's object (`agentHash`).
- **Ended** by the next boot, `volo rm`, and deleting the account. A socket it opened is closed with 4001 when another `up` takes over.
- It cannot send the agent a message or learn its URL.
- If a boot's answer is lost, the saved token is out of date: log in and run `up` again.

### Sign-in code

- **Issued** by `POST /signin` with a login or an owner token: `volo chat`, and `up` after an agent's first `up`.
- **Kept** as a hash with its expiry in the account's `Directory`.
- **Ended** when redeemed, once, or after 5 minutes. Issuing one drops expired codes and sessions and ends no session.

### Chat session

- **Issued** for a redeemed sign-in code and, on volo cloud, for GitHub sign-in on the web (`/auth/github`, then `/auth/callback`, checked against a `volo_state` cookie on `/auth` that lasts 10 minutes).
- **Kept** in the cookie `volo` (HttpOnly, SameSite=Lax, Secure over https, 30 days), and as a hash with its expiry in the `Directory`.
- **Ended** by Sign out (`POST /d/signout` or `POST /auth/logout`), Sign out everywhere, deleting the account, and after 30 days.
- A browser sends the cookie with every request to the server, so it takes a request with a session that is not a plain GET, or that opens a WebSocket, only when its `Origin` is its own.
- It cannot register, rotate or remove an agent, though on volo cloud it can delete the whole account.

### Login

- **Issued** on volo cloud through GitHub's device flow (`POST /auth/device`, then `POST /auth/device/poll`), to `volo login` and to the app. Each sign-in gets its own login. GitHub's token is used once to learn who signed in and is kept nowhere.
- **Kept** as a hash in the `Directory`, with no expiry; the CLI keeps it in `~/.volo/config.json` (mode 0600), the app in the Keychain.
- **Ended** by `volo logout` (`POST /auth/logout`, that login only), Sign out everywhere (`POST /auth/everywhere`: every login, session and sign-in code of the account; the chats and app feeds they opened close, and the app's devices are no longer notified), and deleting the account.
- Ending a login leaves the agents' addresses working: each runs on its own agent token.

### Owner token

- **Issued** as the server's `OWNER_TOKEN`:
  - the local server: made once in `~/.volo/relay/owner.env` (mode 0600). It listens on 127.0.0.1 only, so only code already running on the machine can use it.
  - a server `volo serve` runs: `VOLO_OWNER_TOKEN` when it starts, or else made once in `<data>/owner.env` (mode 0600). Machines take it with `volo login --host <url>`, from a hidden prompt or `VOLO_OWNER_TOKEN`. Everyone who logs in to it holds this one token.
  - demo.volo.science: App Review's password.
- **Replaced** for `volo serve` with a new `VOLO_OWNER_TOKEN` or `owner.env` and a restart, or for the demo server with `npx wrangler secret put OWNER_TOKEN --name volo-demo`, then `volo login --host` on each machine. Agents keep running on their agent tokens.
- On a server with accounts the owner routes ignore it. volo cloud sets none.

## What every credential shares

- **32 random bytes**, base64url. On a server with accounts each starts with its account: `<account>.<secret>`, the account being 12 of `[a-z0-9]`. The server finds the account's objects from it with no lookup, and the object then checks the whole credential. One that names no account points at an account with nothing in it, and is refused like any wrong one.
- **Only SHA-256 hashes are stored**, and they are compared in constant time.
- **A wrong one** is a 401 (`{"error":"unauthorized"}`), except a link key: a wrong, rotated-out or unknown one gets the same 404, byte for byte, as an agent that does not exist, so a holder learns nothing about which agents exist.
- **Every answer** carries `Referrer-Policy: no-referrer`, so a page's URL never reaches another site, and `Cache-Control: no-store` unless the route sets its own.
- **No request logs.** The server's Workers run with `observability` off (`server/wrangler.jsonc`), so the URLs asked for, link keys among them, are not kept. `npx wrangler tail` still shows them live to whoever runs it.
- **https only**, except the local server, on 127.0.0.1.
- **Not handed to harnesses.** Every `VOLO_*` variable is removed from the environment of a harness turn.

## Tests

`server/test/routes.test.ts` holds the cases where a credential is wrong, rotated out or used where another belongs.
