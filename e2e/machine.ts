import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

/**
 * A computer connected to the organization of a walk: the manager answers only from a runtime. It is the product's
 * own program with the walk's engine: `env` is what the walk's server is started with, `code` the one-time code of that server.
 * `codexOnly`: it has Codex alone, with no sign-in.
 */
export async function connectMachine(env: NodeJS.ProcessEnv, code: string, codexOnly = false) {
  const agent = new URL('../server/runtime-agent.ts', import.meta.url).pathname, dir = mkdtempSync(join(tmpdir(), 'sdlc-machine-')), root = join(dir, 'sdlc'), engine = join(dir, 'claude')
  // no engine named: this computer's own, with its own sign-in (a real model, e2e/pm.ts)
  if (env.SDLC_CLAUDE_BIN) writeFileSync(engine, `#!/bin/sh\n[ "$1" = --version ] && { echo '9.9.9 (Claude Code)'; exit; }\nexec '${env.SDLC_CLAUDE_BIN}' "$@"\n`, { mode: 0o755 })
  const codex = join(dir, 'codex'); if (codexOnly) writeFileSync(codex, `#!/bin/sh\n[ "$1" = --version ] && { echo 'codex-cli 9.9.9'; exit; }\necho 'Not logged in'; exit 1\n`, { mode: 0o755 })
  mkdirSync(join(dir, 'login'))
  const its = { ...env, SDLC_CODEX_BIN: codexOnly ? codex : '/nonexistent', ...(codexOnly ? { SDLC_CLAUDE_BIN: '/nonexistent' } : env.SDLC_CLAUDE_BIN ? { SDLC_CLAUDE_BIN: engine, CLAUDE_CONFIG_DIR: join(dir, 'login') } : {}) }
  await promisify(execFile)(process.execPath, [agent, 'join', root, `http://127.0.0.1:${env.WALK_API_PORT}`, code], { env: its })
  const p = spawn(process.execPath, [agent, 'run', root], { env: its, stdio: 'ignore' })
  return { stop: async () => { const gone = new Promise(r => p.once('exit', r)); p.kill('SIGTERM'); await gone; rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) } }
}
