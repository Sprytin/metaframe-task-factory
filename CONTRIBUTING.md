# Contributing

## Run it for development

You need Node 24 and git.

```sh
git clone https://github.com/Sprytin/metaframe-task-factory.git
cd metaframe-sdlc
npm ci
SDLC_DATA=/tmp/sdlc-dev npm run server   # the server on :5182, restarts when its files change
npm run dev                              # in a second terminal: the page on http://localhost:5181
```

`SDLC_DATA` keeps your experiments away from a studio you use. If one is running, stop it first: it takes the same port.
Where things are: [docs/setup.md](docs/setup.md). The rules of the code, for people and agents: [AGENTS.md](AGENTS.md).

## Check

```sh
npm run typecheck
npm run lint
npm test
```

They cost nothing: a stand-in plays the agent. GitHub runs the same on every pull request, and installs the program from
nothing on Ubuntu and macOS (`npm run e2e:fresh -- here` does that on your computer, in a temporary home folder; it needs
`npx playwright install --only-shell chromium` once).

## Propose a change

1. For anything bigger than a fix, open an issue first, so that no work is lost.
2. One change in one pull request, as small as it can be. A change of the server comes with a test in `server/test/`; a change
   of the look with a screenshot and by [docs/design-system.md](docs/design-system.md).
3. Say what changes for people and how you checked it. Code written by an agent is welcome if you have read it and tried it.

Your change is taken under the project's [license](LICENSE). A security hole goes [privately](SECURITY.md), not here.

## Add a language

No code: a folder in `locales/` and a line in `locales/languages.json`, step by step in
[docs/localization.md](docs/localization.md). Corrections of the Chinese draft are welcome too.

## Behaviour

Be kind, and argue about the work, not the person. Insults, harassment and publishing someone's private data get the comment
removed and its author blocked. If it happened to you, report the comment to the maintainers through GitHub's “Report content”.
