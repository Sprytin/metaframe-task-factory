# Metaframe Task Factory: rules for agents

The product that runs your task: a React UI (`src/`), a Node server without a build step (`server/`), SQLite.
`README.md` is the front page, `docs/setup.md` the setup, `docs/server.md` the server, `docs/design-system.md` the look.


## Check
- `npm ci` once in a new worktree. Then `npm run check` when the change is ready: types, lint and tests. It runs once per
  state of the code and answers at once if these files are already green, so nobody after you repeats it.
- Who may import whom is held by `server/test/layers.test.ts`.
- A server change comes with a test in `server/test/`. Find similar ones there.
- A UI change: look at it in a browser on a copy of your own, never on people's data. `node e2e/walk-env.ts` starts one
  (`WALK_WEB_PORT`, `WALK_API_PORT` if the ports are taken) and prints its address; stop it after. `e2e/walk-new-task.ts`
  shows how to drive it: an account and a task made through the API, then clicks and a screenshot.

## Write
- No text for people in the code: `locales/`, all languages at once (`docs/localization.md`). Short, with no explaining paragraphs. Controls, colours and spacing: `docs/design-system.md`.
- The smallest change that does the task. Docs that describe what you changed change with it.
- Commits in English, one thought each; the body says why.

