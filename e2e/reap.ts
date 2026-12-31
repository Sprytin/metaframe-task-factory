import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

// What a walk starts ends with it, however the walk ends: agents run detached so that they outlive a server restart, so a
// server that died on its own, or a walk process killed without a word, left them waiting for input, holding the agent's
// run open until systemd's limit. A watcher outside this process's tree waits for it to go, then kills what carries its
// mark (server, vite) and every agent whose run folder is under this walk's data (agents do not get the server's env).
// `tmp`: the walk's temp folder, gone with it too, a failed or killed walk's as well.
export function reapAfterMe(data: string, tmp = '') {
  const mark = process.env.SDLC_WALK = randomUUID()
  const watch = `while kill -0 "$1" 2>/dev/null; do sleep 1; done
for pass in 1 2; do for e in /proc/[0-9]*/environ; do grep -qz -e "^SDLC_WALK=$2\\$" -e "^SDLC_RUN_DIR=$3/" "$e" 2>/dev/null || continue; p=\${e#/proc/}; kill -9 "\${p%/environ}" 2>/dev/null; done; done
[ -z "$4" ] || { sleep 1; rm -rf -- "$4"; }`
  // started from a shell that leaves at once, so the watcher's parent is init and no kill of this tree reaches it
  spawn('/bin/sh', ['-c', 'sh -c "$0" reap "$1" "$2" "$3" "$4" </dev/null >/dev/null 2>&1 &', watch, String(process.pid), mark, data, tmp],
    { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } }).unref()
}
