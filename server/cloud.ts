import { tr } from './lang.ts'
import { randomBytes, randomUUID } from 'node:crypto'
import { connect } from 'node:net'
import type { Runtimes } from './runtimes.ts'
import type { Store } from './store.ts'

/**
 * The cloud of a new organization: a container of its own on the server for people from outside, made without
 * anyone's hand. It is a runtime like any other, only its document is there before the machine joins («готовится»), agents
 * go to it from the start, and they work under the organization's own subscriptions (`Usage.lend`), not a login made inside.
 *
 * This server has neither root nor docker. deploy/user-box.sh has them, behind a socket, and takes `create <id> <code>`
 * and `remove <id>`; the id is random and made here. No place left or not started: the runtime goes, as if there were none.
 */
const JOIN_MS = 5 * 60_000
type Row = { box: string; runtime_id: string; user_id: string; at: number }

export class Cloud {
  private store: Store
  private runtimes: Runtimes
  private socket: string
  private log: (s: string) => void
  private asking = new Set<string>()
  private timer: NodeJS.Timeout
  constructor(store: Store, runtimes: Runtimes, socket: string, log: (s: string) => void) {
    this.store = store; this.runtimes = runtimes; this.socket = socket; this.log = log
    // kept until the container is really gone: its runtime may go while the helper is down
    store.db.exec(`CREATE TABLE IF NOT EXISTS clouds (box TEXT PRIMARY KEY, runtime_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL)`)
    this.timer = setInterval(() => this.sweep(), Number(process.env.SDLC_CLOUD_TICK_MS ?? 5000)); this.timer.unref()
  }
  stop() { clearInterval(this.timer) }

  /** A container for a new organization; one to a person, the places are few. */
  give(orgId: string, userId: string) {
    if (this.store.db.prepare('SELECT 1 FROM clouds WHERE user_id = ?').get(userId)) return
    const box = randomBytes(8).toString('hex'), id = randomUUID().slice(0, 8)
    this.store.db.prepare('INSERT INTO clouds (box, runtime_id, user_id, at) VALUES (?, ?, ?, ?)').run(box, id, userId, Date.now())
    this.store.put('runtimes', { id, orgId, name: tr('shared.cloud.metaframe_cloud'), cloud: true, host: '', os: '', engines: [], root: '', url: '', online: false, createdAt: Date.now() }, orgId, 'server')
    this.store.patch('orgs', orgId, { runtime: id }, 'server')
    const { code } = this.runtimes.newCode(orgId, id)
    // after the write that makes the organization is through: a container is not undone with it
    setImmediate(() => {
      if (this.store.get('runtimes', id)) void this.ask(box, `create ${box} ${code}`).then(said => {
        this.log(`${id} box=${box} org=${orgId}: ${said}`)
        if (said !== 'ok') this.giveUp(id)
      })
    })
  }
  /** Only one that never joined: the rest is a person's to remove. */
  private giveUp(id: string) { if (this.store.get('runtimes', id)?.root === '') this.runtimes.remove(id) }

  private sweep() {
    for (const { box, runtime_id, at } of this.store.db.prepare('SELECT * FROM clouds').all() as unknown as Row[]) {
      if (this.asking.has(box)) continue
      if (!this.store.get('runtimes', runtime_id)) void this.ask(box, `remove ${box}`).then(said => {
        if (said === 'ok') this.store.db.prepare('DELETE FROM clouds WHERE box = ?').run(box)
        this.log(`box=${box} removed: ${said}`)
      })
      else if (Date.now() - at > JOIN_MS) this.giveUp(runtime_id)
    }
  }

  private async ask(box: string, line: string): Promise<string> {
    this.asking.add(box)
    try {
      return await new Promise<string>((ok, no) => {
        let said = ''
        const c = connect(this.socket, () => c.write(`${line}\n`))
        c.setTimeout(JOIN_MS, () => c.destroy(new Error('no answer')))
        c.on('data', d => { said += d }).on('error', no).on('close', () => ok(said.trim().slice(0, 20) || 'no answer'))
      })
    } catch (e) { return (e as Error).message } finally { this.asking.delete(box) }
  }
}
