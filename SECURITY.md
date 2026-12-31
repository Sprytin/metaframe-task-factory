# Security

## Before you run it
- Agents run commands with the rights of the user the server runs as. The sandbox (`SDLC_SANDBOX=on`, Linux with bubblewrap) is off
  by default. Run the server as a user that has only what agents may read, change and lose.
- One server is one trusted team: every member can make agents run commands on it.
- It listens on `127.0.0.1`. Do not open it to the internet without https in front, with `SDLC_SECURE_COOKIE=1`.
- The studio works through the Claude Code, Codex and Antigravity you signed in to yourself, or an API key. It has no sign-in of its own
  for them, does not open or keep their login files, and asks only their commands whether you are signed in and what is left. “Open
  terminal” runs one of three fixed commands, for the first account only and only when the page is open on the same computer.
- An agent runs as the same user as these programs, so without the sandbox it can read that user's files, their logins among them.
- Text from outside (a webhook, an alert) can carry instructions for an agent. Such a task is worked without files and a terminal
  until a person ticks “Trust the text” on the start's card.

How it is built: “Security model” in [docs/setup.md](docs/setup.md).

## Report a hole
Privately: the “Security” tab of this repository, “Report a vulnerability”, or a letter to [sprytin4job@gmail.com](mailto:sprytin4job@gmail.com). Not in a public issue. Say how to repeat it and
which commit it is. Only the latest `main` gets fixes.
