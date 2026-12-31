import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

// What a test starts ends with it, even when the test is killed before its after(): agents run detached so that they
// outlive a server restart (outlive.ts), and a test stopped by `timeout` or an agent's tool limit once left them waiting
// for input for good, holding the agent's run open until systemd's limit. Everything the test starts carries its marker
// (FAKE_ reaches agents through SDLC_PASS_ENV); a watcher outside the test's process tree kills those once it is gone.
const mark = randomUUID()
process.env.FAKE_TEST_OWNER = mark
const watch = `while kill -0 "$1" 2>/dev/null; do sleep 1; done
for pass in 1 2; do for e in /proc/[0-9]*/environ; do grep -qzx "FAKE_TEST_OWNER=$2" "$e" 2>/dev/null || continue; p=\${e#/proc/}; kill -9 "\${p%/environ}" 2>/dev/null; done; done`
// started from a shell that leaves at once, so the watcher's parent is init and no kill of the test's tree reaches it
spawn('/bin/sh', ['-c', 'sh -c "$0" reap "$1" "$2" </dev/null >/dev/null 2>&1 &', watch, String(process.pid), mark],
  { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } }).unref()
