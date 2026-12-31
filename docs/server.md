# How the server is put together

One Node 24 process, TypeScript run as it is, with no build step. The data is one SQLite file in `$SDLC_DATA`, beside the
files people attached and, with `SDLC_SIGN_IN=1`, the engines' sign-ins. `server/main.ts` starts it, `server/app.ts` holds the routes.

## The page and the data

The page keeps a copy of its organizations in the browser (`src/db.ts`, Dexie). It loads a snapshot when a person signs in, sends
every change to `POST /api/ops`, and gets everyone's changes over one Server-Sent Events feed. So the page reads only its copy,
and other tabs and people see a change at once. `server/store.ts` keeps the records and says who may see and write each one.
What only the server may write (runs, people, copies of the code, the managers’ chats) a change from the page does not touch.

## A task at work

1. A task comes to a step that has an agent. `server/runner.ts` queues it; `src/queue.ts` says how many work at once and
   who goes first, the same for the server and the page.
2. The code: a git worktree of its own for each task, on the branch `sdlc/<task>` (`server/runner.ts`).
3. The engine, Claude Code, Codex or Antigravity, starts as a separate program (`server/engines.ts`) with the agent's prompt, the
   project's and the cycle's rules (`src/cycle.ts`), its skills and the whole task. It runs outside the server
   (`server/outlive.ts`), so a restart of the server does not break it.
4. Its output becomes the audit: turns, tokens, cost and time, live.
5. Its last reply is a comment in the task. A last line may say where the task goes or that it waits for a person; else it goes
   along the arrow of the cycle. A person's step waits for the person.

## The other parts

| Part | Where |
| --- | --- |
| Accounts, sessions, organizations, invitations | `server/auth.ts` |
| Subscriptions, their limits and which one a run takes | `server/accounts.ts`, `server/usage.ts` |
| Claude Code, Codex and Antigravity under their own sign-in, the terminal window for it | `server/programs.ts` |
| Project manager: a chat that changes tasks and cycles by tools | `server/pm.ts`, `server/pm-tools.ts` |
| The product's MCP server, for agents and for programs outside | `server/sdlc-mcp.ts`, `server/oauth.ts` |
| Other computers that agents work on | `server/runtimes.ts`, `server/runtime-agent.ts` |
| Files of tasks and messages | `server/files.ts` |
| Text from outside: such a task gets no files, terminal or code until a person trusts it | `server/strangers.ts` |
| Texts in every language | `server/lang.ts`, [localization.md](localization.md) |

Secrets are encrypted with a key that lies outside the database. The page gets only that one is set and its last characters; an
agent gets those it was granted, as environment.

## Tests

`server/test/` starts the real server on a scratch folder, with stand-ins for the engines (`fake-claude.mjs` and its
neighbours), so no test costs anything. `server/test/layers.test.ts` holds who may import whom.
