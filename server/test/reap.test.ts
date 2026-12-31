import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

// A test killed before its after() (by `timeout`, an agent's tool limit) once left its detached agents waiting for good
// and held the agent's run open; reap.ts ends what the test started once the test is gone, and only that.
test('what a killed test started ends with it, and nothing else does', async () => {
  const stranger = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
  const t = spawn(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('./reap.ts', import.meta.url).href)})
const { spawn } = await import('node:child_process'); const a = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
console.log(a.pid); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  const [line] = await once(t.stdout!, 'data'), agent = Number(String(line).trim()), alive = (p: number) => { try { process.kill(p, 0); return true } catch { return false } }
  try {
    assert.ok(alive(agent), 'its agent runs'); t.kill('SIGKILL')
    for (const end = Date.now() + 5000; alive(agent) && Date.now() < end;) await new Promise(r => setTimeout(r, 100))
    assert.ok(!alive(agent), 'its agent is gone'); assert.ok(alive(stranger.pid!), 'a process it did not start is left alone')
  } finally { for (const p of [agent, stranger.pid!]) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
})
