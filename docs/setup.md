# Setup and details

English · [Русский](setup.ru.md)

What [README.md](../README.md) leaves out: installing, settings, a server, how it works inside, security.

- `src/`: the UI (React 19, Vite, Tailwind, Dexie as the local cache).
- `server/`: the API and agent runner (Node 24, `node:sqlite`, no framework).
- `locales/`: every text of the product, a folder per language.
- `docs/server.md`: how the server is put together.

## Languages

English, Russian and Simplified Chinese. The page starts in the browser's language, English when there is no such one;
each person changes it in “Appearance”. An agent answers in the language of its task.

The Chinese is a draft: it has not been read by a native speaker yet, and corrections are welcome. They need no code, only
`locales/zh-Hans/*.json`. A new language is a new folder there: [docs/localization.md](localization.md).

## Run

You need Linux, macOS or Windows with [WSL](https://learn.microsoft.com/windows/wsl/install), and Claude Code, Codex or
Antigravity with your own sign-in, or a Claude or OpenAI API key: agents work through them. In a terminal (on Windows, in Ubuntu):

```sh
curl -fsSL https://raw.githubusercontent.com/Sprytin/metaframe-task-factory/main/install.sh | bash
```

In a minute or two the studio opens at http://127.0.0.1:5182. The command brings what is missing by itself, without `sudo`: Node 24, and
Claude Code with Codex when you have neither. All of it is in `~/metaframe-task-factory` and `~/.local/share/metaframe-task-factory`.

It is tried on Debian, Fedora and Ubuntu in WSL. On a real Mac it has not been tried yet: tell us how it went.

**Agents run commands with the rights of the user the server runs as**, and the sandbox (`SDLC_SANDBOX`) is off by default: give
them only what that user may lose. Never open the studio to the internet without https. More: [SECURITY.md](../SECURITY.md).

### The first result

1. Open http://127.0.0.1:5182 and create the account: the first visitor's is the first one, and sign-up closes after it.
2. Name the team. Where a program says “Sign-in needed”, press “Open terminal” and sign in there (or “Key”); its row turns green by
   itself. Then “Take a ready-made cycle”.
3. Write the first task and name the code in it, a folder or an address: `In ~/my-app add hello.txt that says hello`. The folder is
   a git repository with at least one commit. With no code named, the agent works in an empty folder of its own.
4. The board shows the agents at work. What they did is in the task's thread and on the branch `sdlc/<task>` of your
   repository; the template cycle ends with a release step, which may merge it.

Optional: `ffmpeg` gives agents frames of attached videos; `bzip2` unpacks the dictation models.

### Start, stop, update, remove

```sh
~/metaframe-task-factory/install.sh start        # after a reboot too
~/metaframe-task-factory/install.sh stop         # the agents at work stop too
~/metaframe-task-factory/install.sh update       # the new version, and start; the first command does the same
~/metaframe-task-factory/install.sh uninstall    # your data stays; with --data it goes too
```

On Windows keep the Ubuntu window open: WSL stops with its last window, and the studio with it.

### Accounts and organizations

They work as in Slack:
- An account is a person: name, email, password, photo. It belongs to no organization until the person creates one or
  accepts an invitation. “My account” opens from the person at the bottom of the sidebar.
- An organization holds the projects, agents and subscriptions. One account can be the owner of one and a member of
  another; the switcher is at the top of the sidebar.
- An owner invites an email address in “Organization settings” and sends the link (no mail is sent). The link works for
  that address only, for 30 days. The person accepts: an existing account in the app or by the link, a new person by
  signing up from it.
- An organization always has an owner: the only one hands it over (with the password) before leaving, or deletes it.

### Develop

In a clone, by hand, with Node 24+ (`./install.sh` works there as well, on the code of the clone):

```sh
npm ci && npm run build && npm start   # API + UI on http://127.0.0.1:5182
npm run server             # API on :5182, restarts on server/ changes
npm run dev                # UI on :5181, with /api proxied to :5182 (SDLC_PORT)
npm run check              # types, lint and server tests, once per state of the code (fake engine, no cost)
npm test                   # server tests alone
npm run e2e:fresh          # this page from nothing: the one command in clean Debian and Fedora, the first task, update, removal; and the server's Docker (fake engine)
npm run e2e                # end to end: real server, UI, real haiku agent on a temp repo (a few cents)
npm run typecheck
```

### Settings (environment)

| Var | Default | Meaning |
| --- | --- | --- |
| `SDLC_PORT` / `SDLC_HOST` | `5182` / `127.0.0.1` | where the server listens |
| `SDLC_DATA` | `~/.local/share/metaframe-task-factory` | SQLite db, secret key, repos, worktrees, run files |
| `SDLC_STATIC` | `dist/` if built | the UI the server serves; empty = API only |
| `SDLC_MAX_RUNS` | by memory | the server's own ceiling on agent runs at once: one per GB of the service's `MemoryHigh`, or of half the machine's memory; `0`: no agent runs on the server itself, only on runtimes (a server for people from outside). People change it in “Runtimes” → “This computer” → “Tasks at once” (not when it is `0`), and set the numbers of a cycle and a pool |
| `SDLC_SECRET_KEY` | key file in `SDLC_DATA` | base64 32-byte key that seals secret values |
| `SDLC_SECURE_COOKIE` | off | `1` behind https: `Secure` cookies and HSTS |
| `SDLC_CLAUDE_BIN` / `SDLC_CODEX_BIN` | `claude` / `codex` | engine binaries |
| `SDLC_OPEN_SIGNUP` | off | `1` lets anyone sign up; by default only the first account and invited emails can |
| `SDLC_TRUST_PROXY` | off | `1` reads the client address from `X-Forwarded-For` of a proxy on this host (for the rate limits) |
| `SDLC_ADMINS` | none | with Google: comma-separated addresses of the server's admins; they always get in and keep `invited.txt` from “Admin”, which also shows them how the server is doing (`server/prod.ts`) |
| `SDLC_BACKUPS` | none | the folder of the nightly copies (`<time>/sdlc.db` in each), for “Admin”; without it the copy there is “Unknown” |
| `SDLC_GOOGLE_CLIENT_ID`, `SDLC_GOOGLE_SECRET_FILE`, `SDLC_PUBLIC_URL` | off | all three: sign in with Google only, no passwords. An address gets in when it is a line of `invited.txt` in the data folder or has an organization's invitation; a new account makes its own organization. Google's redirect URI is `<SDLC_PUBLIC_URL>/api/auth/google/callback` |
| `SDLC_SANDBOX` | off | `on` runs agents and stdio connector checks inside bubblewrap (Linux only). The project manager works on a runtime, never here |
| `SDLC_LIMIT_FLOOR` | `2` | percent left at which a subscription's 5-hour or weekly window counts as spent |
| `SDLC_COMPACT_MIN` | `4` | minutes of quiet after which a large Claude Code session is compacted; over 5 its cache is gone, `0` turns it off |
| `SDLC_COMPACT_TOKENS` | `60000` | a session over this many tokens is large: compacted at rest, and not continued once cold |
| `SDLC_SIGN_IN` | off | `1`: sign-ins on the page, many accounts of one service and pools; `0`: never. Unset, it is on only where accounts were signed in on the page before |
| `SDLC_TERMINAL` | by system | the program “Open terminal” starts with the script of the sign-in; `off`: the page shows the command instead |
| `SDLC_SERVER_LOGIN` | off | with `SDLC_SIGN_IN=1`: `1` lets a plan without its own sign-in use the login of the server's user (tests) |
| `SDLC_USAGE` | on | `off` stops reading subscription limits from the accounts (tests) |
| `SDLC_USAGE_TTL_MS` | `120000` (2 min) | how long a login's read limits are kept; the server re-reads every 10 min and on page polls |
| `SDLC_MODELS` | on | `off` skips asking engines for models (offline fallback lists only) |
| `SDLC_MODELS_TTL_MS` | `21600000` (6 h) | how long a subscription's model list is kept before it is asked again |
| `SDLC_LANG` | `en` | the language of what the server says when nobody asks (a person has their own) |
| `SDLC_LOCALES` | none | a folder built like `locales/` whose languages and texts go over the server's own ones |
| `SDLC_VOICE` | on | `off` skips fetching the dictation models (sherpa-onnx, ~75 MB into `<data>/here/voice`, server/voice.ts) |
| `SDLC_ANTHROPIC_URL` / `SDLC_OPENAI_URL` | `https://api.anthropic.com` / `https://api.openai.com` | where model lists are asked |

Keep the encryption key separately from backups of `SDLC_DATA`. Losing it loses all sealed values.

### On a server: Docker

```sh
docker build -t metaframe-task-factory .
docker run --rm -p 127.0.0.1:5182:5182 -v sdlc-data:/data metaframe-task-factory
```

Run it in a clone. Claude Code and Codex are inside; the page shows the command that signs in to them there (`docker exec -it …`), and
the sign-in stays in the volume. The container sees no folders of the server: name a repository by its address in
the task, or add `-v ~/my-app:/my-app` to the second line and name `/my-app`.

### On a server: a service (systemd, user), a production build

```sh
cp deploy/sdlc-server.service deploy/sdlc-server.socket deploy/sdlc-agents.slice ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable sdlc-server.socket sdlc-server
deploy/release.sh            # builds main into ~/.local/share/metaframe-sdlc-app/releases/<sha>, switches current, restarts
```

The product is then the production build at `http://127.0.0.1:5182` (UI and API from one server). Each release lives
in its own folder, so work in the checkout (`npm run dev` on :5181, proxying `/api` to :5182) never changes what
:5182 serves. The script keeps the last 3 releases; it prints the rollback command in its header.

## A new account

It starts with no organization: the person creates one or accepts an invitation.

## A new organization

It starts clean: its set-up asks for a name, models and the first project, which gets two template cycles and no tasks.
- “Development”: To do (waits for a person) → In progress (`dev`, `implement`: a small task is done at once, a large one
  starts with a page of plan in its thread) → Code review (`checker` on Sonnet, edits nothing, `check`) → Testing (`dev`, one
  line when the review has already walked the person's scenario on this code) → Release (`releaser`, `ship`) → Done.
- “Service cycle”: nightly “Janitor” (`ops` on Haiku, `gc`), weekly “Refactoring” (`dev`, `simplify`) → Review
  (`checker`, `check`) → Release (`releaser`, `ship`) → Done.

Five template agents: `pm`, `dev` (Opus, lifetime “One per task”: one engine session carries a task through its
steps, each step a short message with that step's skill), `checker` (a fresh-context reviewer), `releaser` (Sonnet, a new
session that gets the branch, its commits and the way back, not the developer's session) and `ops` (cheap
housekeeping). Each has a one-line `why` for being separate, after
[Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/). An org made before this keeps its
agents; a new project or a cycle from a template adds the missing template agents and skills. When a template text gets
simpler, the server brings the old copies up to date at start, only those nobody edited, and
takes out a planning step that “In progress” has taken over, its tasks going along (`server/template-update.ts`).

The template agents, skills and steps are in `src/templates.ts`: plain lines, no markup, only what the model does not
know by itself; the guides they follow are listed there. The store in “New cycle”, about 30 cycles from
the household to development, is in `src/cycle-templates.ts`.

Samples live in one separate organization: “Demo organization” in the organization switcher (only where vite runs with `VITE_DEMO=1`, as `e2e/walk-env.ts` does) makes it on the first visit,
with sample tasks no agent runs, stub secrets and made-up limits. The server takes made-up limits only there. It is
deleted like any organization, from its settings. When a browser's prototype data is imported on first sign-in, its
samples stay behind.

## How a run goes

1. A task enters a step that has an agent: it is created there by a person, or moved there.
2. The server queues the run. It prepares the workspace: a git worktree of the task's repository on the branch
   `sdlc/<task>`. Each task keeps its own repository, so one board can hold tasks of different code: a new one begins in
   its parent's or the one most of the board's last tasks are about, and the agent, before any edit, names another when
   the task is about other code, or asks. With no code known yet it starts in a scratch folder and finds it. A wrong one is
   put right in the task (“Code”, when there are several), in its thread, or over MCP (`task_update`).
3. It starts the engine with the agent's model, prompt, skills, tools, permissions, limits, granted secrets
   (as env vars), and MCP servers. The built-in `sdlc` server lets the agent find, read, comment, create, move
   and start other tasks of the organization.
4. Each turn of the engine's stream is saved into the run's audit (thinking, text, tool calls and results, tokens, $).
5. At the end the task moves to the step the agent chose, or else to the cycle's next step. A person's step waits
   for the person it names, or the one leading the task. On failure the task is marked failed with the reason. A run outlives a restart of the server; one that died with the computer is retried once.

## Accounts: subscriptions and pools

What an agent runs on is real, not a mock.

- **The programs' own sign-in** is what a new installation works on (`server/programs.ts`): Claude Code, Codex and Antigravity as the
  user the server runs as is signed in to them. The studio has no sign-in for them, makes no login folders and opens no login file.
  Each program is one subscription, made when its own command says it is signed in (`claude auth status`, `codex login status`,
  `agy login --status`); only the first account of the installation sees them. “Open terminal” opens a window with the program's
  own sign-in on this computer (macOS Terminal, a terminal of the Linux desktop, a Windows window from WSL), only for a page open on
  the same computer; elsewhere, and in Docker, the page shows the command to type. The limits are what `claude -p /usage` and
  `codex app-server` answer; what a program does not say is not shown.
- **Sign-ins on the page**, many accounts of one service and pools are off, and `SDLC_SIGN_IN=1` turns them on. An installation that
  already has accounts signed in on the page keeps them by itself. Anthropic does not let other products offer a Claude sign-in or
  route requests through people's subscriptions ([its rules](https://code.claude.com/docs/en/legal-and-compliance)): read them first.
  What is said below about login folders, their tokens and pools is about this way.
- A **plan** subscription is one account with its own engine login: provider `anthropic` is Claude Code, `openai` is Codex.
  “Connect” or “Sign in” starts the CLI's own sign-in (`server/login.ts`) in a scratch folder; when it succeeds the login
  moves to `SDLC_DATA/logins/<subscription id>` (its `configDir`, set by the server only). An account that another
  subscription of the org already has is refused (“This account is already connected: …”). A plan nobody signed in to runs
  nothing: its tasks wait with the reason. The login of the user the server runs as is used only with `SDLC_SERVER_LOGIN=1`.
- An **API key** subscription names a secret (`secretName`, e.g. `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) of the org. The
  runner puts its value into that run's environment only (Codex gets it as `OPENAI_API_KEY` and `CODEX_API_KEY`); it is
  never logged or returned. A plan run drops a server-wide API key from the environment so the plan's login is the one used.
- **Models** come from each subscription's engine: Claude asks Anthropic's `/v1/models` with the key or the plan's own
  login; an OpenAI key asks OpenAI's `/v1/models`; a Codex plan reads Codex's own model cache (`models_cache.json`). The
  server keeps the list on the subscription (`models`, `modelsFrom: api | cli | fallback`, `modelsAt`, `modelsError`),
  asks again after `SDLC_MODELS_TTL_MS`, on “Check” and when the account changes, and keeps the last good list if a
  request fails. `src/models.ts` holds the offline fallback lists and the one price table (cost estimates, cheapest model).
- **Status.** `GET /api/orgs/:id/subscriptions/status` (`?fresh=1` skips the 60 s cache) checks each account with
  `claude auth status` / `codex login status` (15 s timeout) and returns `{loggedIn, method, account?, error?}` per
  subscription, never an email or token. The server writes `status: connected | attention` onto the subscription.
- **Limits** are read from each plan's own login, spending no tokens (`server/usage.ts`): Claude from Anthropic's
  `/api/oauth/usage` with the login's OAuth token (an expired token is renewed by `claude -p /usage`, a local command
  that makes no model call; a tripwire logs and stops it if it ever reports cost or turns), Codex from `codex app-server`'s
  `account/rateLimits/read`. They are stored as `limit5h` / `limitWeek` (percent left), `reset5hAt` / `resetWeekAt`,
  `limitWeekMins` (the long window's length: a week, or 30 days on a free ChatGPT plan), `usageAt`, `usageError` and
  `accountKey` (a hash of the account id, which the sign-in compares). They are read on the
  status call (kept `SDLC_USAGE_TTL_MS`; `?fresh=1` re-reads a read over 30 s old; a 429 keeps the last numbers and waits 10 min; no network or a 5xx keeps them too and is tried again in 30 s), 5 s after start and every 10 minutes, and the subscriptions page polls every
  2 minutes; the engines' own `rate_limit_event` / `rate_limits` during runs update them too. Clients cannot write these fields.
- **No probes.** Nothing calls a model to check an account: not on create, not on “Sign in”, not on opening a page or
  clicking “Check” / “Account” (it would spend the limit it asks about). An agent page shows,
  zero-token, the account its next task would run on.
- **Pools.** An agent's “pool or subscription” names a pool or one subscription; the setting is what runs. A subscription is that one alone, even if it sits in a pool; when it is
  spent the task waits for it. A one-time migration (`agentsToPools`, meta `agents-to-pools`) moved agents that named a
  pool member onto that pool, since the pool is what had served them. For a pool the runner
  takes the pool's members of the agent engine's provider that have credentials and are not exhausted (5-hour or weekly
  limit 2% or less left and its reset still ahead; a window past its reset counts as refilled), then picks by strategy:
  `most-left` the most 5-hour limit left (unknown counts as 100), `in-order` the first of `members`, whose order is changed in the pool's dialog. `slots` is the pool's most
  concurrent runs; a subscription has the same number (4 until set) for the agents set on it directly, a cycle may have a smaller one
  (`parallel`, on its board). The rest wait in the queue, the task closest to the end of its cycle first, unless the cycle is set
  by hand (“Manually” over its board; `src/queue.ts`). With no usable account the task waits with a note in its log and starts when
  a limit refills (checked every minute) or an account is added. An
  agent with no subscription waits, unless `SDLC_SERVER_LOGIN=1`. When its pool or subscription is deleted, the server moves it to the
  pool's first account for its engine, else to the organization's only one that fits (`nextAccount`, `src/queue.ts`); with neither it waits. The chosen account is on the run (`subscriptionId`), shown as “Account” in the task's audit, and in the runner log (`sub=`).

## Runtimes: agents on other machines

“Runtimes” → “Connect” gives one command for another machine (only curl is needed there)
or for a container here (Docker); Git, the engines and their sign-ins are then buttons of the same window, which asks who works there. “Where it works” of an agent or a task changes it. The machine calls this server with its own key, so it has to reach the address in the
command, by https: the secrets granted to an agent go there with its work, subscriptions and their keys do not. It lives in `~/.sdlc-runtime` there, its log in `log` or `journalctl --user -u
sdlc-runtime`.

## Security model

- One server is one trusted team. Its members can run agents and stdio MCP commands on the host, with the
  rights of the server's user. Agents run as plain engine processes in their worktree. Codex on “Auto” has walls of its
  own (`workspace-write`): it writes its worktree, its run folder, /tmp and the git folders a commit on its branch needs
  (`gitRoots`; its branch moves to `sdlc/<task>/work`, so that no other branch is open with it), and has the network, which its own ports and Chromium need too. With `SDLC_SANDBOX=on` agent
  runs and stdio connector checks run inside bubblewrap instead (`server/sandbox.ts`): a
  read-only root, an empty home, the worktree, run folder and engine login writable, the server's data folder unreadable,
  the repo's `.git/hooks` and `.git/config` read-only. Without it they run as the server's user: give them a repo and
  tools you would give a teammate. A repo that is, or contains, the server's data folder or
  home folder is refused, and so is a subscription login folder over the data, the server's code or the home folder.
  The server's own git commands never run repo hooks. In the sandbox the login folder stays writable during a run (the login refreshes
  there); settings or instructions a run leaves in it (`CLAUDE.md`, `commands/`, `config.toml` …) are removed when the run
  ends. A session of the engine on the host that starts meanwhile could read them, so give the product login folders
  of its own rather than the ones you work in.
- A server for many organizations (`SDLC_MAX_RUNS=0`, prod) runs nothing of theirs on its host: agents run in each
  organization's container, a stdio connector is refused on the host, a video is opened by `ffmpeg` only inside bwrap (no bwrap: no frames), and neither an HTTP connector, a task's repository nor a
  server folder may lead into the host's networks (loopback, private, link-local). The address is judged where the
  connection is made (`server/outward.ts`): a connector's at each connection, git's held to the public IP found at the check,
  https only, no redirects; a name that does not resolve is refused. `X-Forwarded-For` is believed
  only from this host itself (the proxy), not from a container on the bridge.
- Run tokens (an agent's key to the `sdlc` MCP server) are stored hashed and live only for the run.
- A person's own program opens the same server by signing in through the browser (`server/oauth.ts`): the lines for Claude Code
  and Codex are in Skills → Connectors → sdlc, and so is “Disconnect”. Its access lives an hour and renews itself; only hashes
  are stored. Behind https set `SDLC_SECURE_COOKIE=1`, or the addresses it is given start with `http`, and let the proxy pass
  `Host` and `/.well-known/`. `node e2e/mcp-sign-in.ts` checks it with both real programs and no paid call.
- Access tokens open it without a browser. They are made and revoked on the same page,
  shown once and stored hashed. With Claude Code, the token in `~/.sdlc-token` (mode 600) and never in its settings:

  ```sh
  claude mcp add-json -s user sdlc '{"type":"http","url":"http://127.0.0.1:5182/api/mcp","headersHelper":"printf '"'"'{\"Authorization\":\"Bearer %s\"}'"'"' \"$(cat ~/.sdlc-token)\""}'
  ```
- Sign-up is closed after the first account: an address needs a waiting invitation (Organization settings → Invitations;
  `SDLC_OPEN_SIGNUP=1` opens it to all). An invitation makes nobody a member until they accept it, and its link works
  only for its address. Changing the email or the password asks for the current password; a new password signs the
  other devices out. Sign-in is rate-limited per address and per email.
- Secret values are sealed at rest with `secret.key`, never returned by the API, and reach an agent only as the
  env vars it was granted, on a runtime too. A value the engine prints is `[secret hidden]` in the run's journal and the task (`server/hide.ts`). A connector header `secret:NAME` sends that secret to the connector's URL, so any
  member who can edit connectors can send an org secret to a URL of their choice.
- A subscription's config dir is a path on the server: members who can edit subscriptions can point an engine at any login
  folder the server's user can read. Same trust as running agents at all.
- HTTP connectors are probed from the server, so they can reach addresses the server can reach (agents have network too).
- Every answer carries a Content-Security-Policy and `X-Frame-Options: DENY` (`CSP` in `server/app.ts`): a new outside font, picture
  or script needs a place there, and vite's dev page does not show it missing; `WALK_BUILT=1 node e2e/walk-env.ts` does.
- Behind https set `SDLC_SECURE_COOKIE=1`; it also sends HSTS for this host, a year. Listen on `127.0.0.1` unless a proxy with TLS is in front.

## License

See [LICENSE](../LICENSE).
