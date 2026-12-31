// The second half of sessions.test.ts, in a process of its own so that both halves run at once
(globalThis as { sessionsB?: boolean }).sessionsB = true
await import('./sessions.test.ts')
