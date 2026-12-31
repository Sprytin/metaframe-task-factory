import { spawn } from 'node:child_process'
import { mkdirSync, openSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { createApp } from '../app.ts'
import type { Runtime } from '../runtimes.ts'

type App = ReturnType<typeof createApp>
const engines = (['claude-code', 'codex'] as const).map(engine => ({ engine, version: '1', login: false }))
export const cloudOf = (orgId: string): Runtime => ({ id: `cloud-${orgId}`, orgId, name: 'Облако', cloud: true, host: 'c', os: 'linux', root: '/root/.sdlc', url: '', engines, createdAt: 1 })

/**
 * A runtime for the manager without a machine: what is sent to it runs here in a folder of the conversation, and `sent` tells what
 * that was. The way to a real one is tested in cloud.test.ts and runtimes.test.ts. A plan's token is its folder, so a test sees whose it is.
 */
export function placeFor(app: App, url: string, sent: Array<{ runtimeId: string; cwd: string; env: Record<string, string> }> = []) {
  const { runtimes } = app, pids = new Map<string, { pid?: number; over: boolean }>(), inner = app.pm as unknown as { d: { lend: (s: { configDir?: string }) => Promise<Record<string, string>> } }
  inner.d.lend = async s => ({ CLAUDE_CONFIG_DIR: s.configDir ?? '' })
  runtimes.remote = (id, dir, runDir, p) => ({
    alive: () => !pids.get(id)?.over,
    stop: () => { const x = pids.get(id); if (x?.pid && !x.over) try { process.kill(-x.pid, 'SIGTERM') } catch { /* gone */ } },
    start: ({ cmd, env, input }) => {
      sent.push({ runtimeId: p.runtimeId, cwd: p.cwd, env })
      const cwd = join(dirname(dirname(dir)), 'there', basename(p.cwd)); mkdirSync(cwd, { recursive: true })
      const { CLAUDE_CONFIG_DIR: _own, ...base } = process.env, c = spawn(cmd[0], cmd.slice(1), { cwd, env: { ...base, ...env, SDLC_RUN_DIR: runDir }, detached: true, stdio: ['pipe', openSync(join(dir, 'out'), 'a'), openSync(join(dir, 'err'), 'a')] })
      const x = { pid: c.pid, over: false }; pids.set(id, x)
      c.stdin!.on('error', () => {}); c.stdin!.end(input ?? '')
      c.on('close', code => { x.over = true; try { writeFileSync(join(dir, 'exit'), String(code ?? 143)) } catch { /* the call's folder is gone */ } })
    },
  })
  const seen = (runtimes as unknown as { seen: Map<string, number> }).seen
  return {
    sent,
    /** It is there and on line until `off`. */
    on(r: Runtime) { app.store.put('runtimes', { ...r, url, online: true }, r.orgId, 'test'); seen.set(r.id, Date.now() + 3600_000) },
    off(id: string) { seen.set(id, 0) },
  }
}
