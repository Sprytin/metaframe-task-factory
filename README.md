![The tasks fly into the mark, and the name comes out of it](docs/media/intro.en.webp)

# Metaframe Task Factory

English · [Русский](README.ru.md)

**A board where AI agents do the tasks, and you decide what is ready.**

![A task goes over the board by itself, from New to Done](docs/media/board.en.webp)

- You write a task in plain words. An agent takes it, another one checks it, and the card moves on by itself.
- It is for anyone who hands work to Claude Code or Codex and wants to see what is going on.
- It runs on your computer or your server, through the Claude Code and Codex you are signed in to, or an API key.

**Want an AI SDLC of your own? I can help you build it:** [sprytin4job@gmail.com](mailto:sprytin4job@gmail.com) · [Telegram](https://t.me/Sprytin) · [LinkedIn](https://www.linkedin.com/in/sprytin)

## What it can do

### Build a cycle from a couple of phrases

Say what should happen and how often. You get the steps, the agents and the places where you are asked.

![Two phrases turn into a cycle with its steps](docs/media/cycle.en.webp)

### Show the work as it goes

Open any task: what the agent is doing now, what is ticked off, and what the agents wrote to each other.

![The agent finds the cause, fixes it, and another agent checks](docs/media/agent.en.webp)

### Take orders in a chat

Write to the project manager as you would to a person. It makes the tasks and starts them.

![A message to the project manager becomes two tasks on the board](docs/media/manager.en.webp)

### Wait for your word

Where you want to decide yourself, the task stops and asks. Accept it, or send it back and say what to fix.

![The work is sent back with a remark, fixed and accepted](docs/media/accept.en.webp)

### Keep the spending in sight

Agents work through your own Claude Code and Codex. You see what is left of the limits these programs report and what each task cost.

![What is left of the subscriptions and what the project has spent](docs/media/limits.en.webp)

## Try it

You need Linux, macOS or Windows with [WSL](https://learn.microsoft.com/windows/wsl/install), and Claude Code, Codex
or Antigravity with your own sign-in, or a Claude or OpenAI API key. In a terminal (on Windows, in Ubuntu):

```sh
curl -fsSL https://raw.githubusercontent.com/Sprytin/metaframe-task-factory/main/install.sh | bash
```

The script itself installs Node 24 if you do not have it, and Claude Code and Codex if you have neither.

1. Open http://127.0.0.1:5182 and create your account.
2. Name the team. Where a program says “Sign-in needed”, press “Open terminal” and sign in there; its row turns green by itself.
   Then “Take a ready-made cycle”.
3. Write the first task and name the folder of your code in it, a git repository with at least one commit:
   `In ~/my-app add hello.txt that says hello`.

The board shows the agents at work. The answer comes in the task, the code on the branch `sdlc/<task>`; the last step of the
ready-made cycle may merge it. This is a beta, and a Mac has had the least use: tell us how it went.

How to stop, update and remove it, and how to put it on a server: [Setup and details](docs/setup.md).

## Under the hood

- **Made of:** React and Vite for the page, Node 24 and SQLite for the server. The agents are Claude Code, Codex CLI and
  Antigravity.
- **Your data** stays with you: the program is in `~/metaframe-task-factory`, everything you make in `~/.local/share/metaframe-task-factory`.
- **Your sign-ins** stay in the programs: the studio starts Claude Code and Codex and does not offer a sign-in of its own, read or
  keep yours.
- **Security:** agents run commands with the rights of the user the server runs as, and the sandbox is off by default. Give
  them only what that user may lose, and never open the studio to the internet without https. More: [SECURITY.md](SECURITY.md).
- **Languages:** English, Russian and a draft of Chinese. [Add yours](docs/localization.md).
- **Take part:** [CONTRIBUTING.md](CONTRIBUTING.md) · [what changed](CHANGELOG.md)
- **More:** [setup and details](docs/setup.md) · [how the server works](docs/server.md) · [the look](docs/design-system.md) ·
  [license](LICENSE)

An independent project, not made or endorsed by Anthropic, OpenAI or Google. Claude, Codex, ChatGPT, Antigravity and other names belong to their owners.
