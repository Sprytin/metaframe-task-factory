# Changelog

## 0.1.1-beta

- Write to an agent while it works, and it reads the message after its current call, without waiting for the next run (Claude Code and Codex).
- A project's home shows how well the work goes over 14 days: done, never sent back, asked a person, price of a done task, broke after release.
- The newest tasks are on top in the board's columns; the queue to the agents keeps its order.
- Panels, dialogs and the sidebar open and close more smoothly.
- Delete a pool or a subscription, and its agents move to another one that fits, so their tasks go on.
- Fixed: an answer to an agent's question always starts the work again, even after some talk in the thread.
- Fixed: a finished agent that had called off its own wake-up no longer holds its task and a seat of the subscription.

## 0.1.0-beta

The first open version, a beta: things may break and change.

- A board where Claude Code, Codex and Antigravity work on tasks step by step, and a person decides what is ready.
- Cycles built from a couple of phrases, with a schedule and the places where you are asked.
- A project manager you write to in a chat.
- What is left of each subscription and what each task cost.
- Installs with one command on Linux, macOS and Windows with WSL, or with Docker.
- English, Russian and a draft of Chinese.
