import { tr } from './lang.ts'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError } from './auth.ts'
import type { Store, Doc } from './store.ts'

/**
 * The secret store: values are sealed with AES-256-GCM under a key kept in a file beside the database (mode 0600), or in
 * SDLC_SECRET_KEY (base64, 32 bytes) when the deployment passes it. The documents the UI syncs carry only that a value is
 * set and its last four characters; the value itself leaves the server only into the environment of an agent run that
 * was granted it.
 */
export class Secrets {
  private key: Buffer
  private store: Store
  constructor(store: Store, dir: string) {
    this.store = store
    const fromEnv = process.env.SDLC_SECRET_KEY
    if (fromEnv) this.key = Buffer.from(fromEnv, 'base64')
    else {
      const file = join(dir, 'secret.key')
      if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 })
      this.key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')
    }
    if (this.key.length !== 32) throw new Error('secret key must be 32 bytes')
  }

  seal(plain: string): string {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key, iv)
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
    return [iv, c.getAuthTag(), body].map(b => b.toString('base64')).join('.')
  }

  open(box: string): string {
    const [iv, tag, body] = box.split('.').map(s => Buffer.from(s, 'base64'))
    const d = createDecipheriv('aes-256-gcm', this.key, iv)
    d.setAuthTag(tag)
    return Buffer.concat([d.update(body), d.final()]).toString('utf8')
  }

  /** Takes the value out of a secret document the client sent: stores it sealed, returns the document to keep. */
  absorb(doc: Doc, orgId: string): Doc {
    const { value, ...rest } = doc as Doc & { value?: unknown }
    if (typeof value === 'string' && value.length > 0) {
      const saved = this.store.db.prepare(`INSERT INTO secret_values (id, org_id, box, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET box = excluded.box, updated_at = excluded.updated_at WHERE secret_values.org_id = excluded.org_id`)
        .run(doc.id, orgId, this.seal(value), Date.now())
      if (!saved.changes) throw new HttpError(403, tr('server.secrets.no_access_to_the_secret'))
      return { ...rest, value: '', set: true, tail: value.slice(-4) }
    }
    const had = this.has(doc.id, orgId)
    return { ...rest, value: '', set: had, tail: had ? (rest as { tail?: string }).tail ?? '' : '' }
  }

  has(id: string, orgId: string): boolean { return !!this.store.db.prepare(`SELECT 1 FROM secret_values WHERE id = ? AND org_id = ?`).get(id, orgId) }

  reveal(id: string, orgId: string): string | undefined {
    const row = this.store.db.prepare(`SELECT box FROM secret_values WHERE id = ? AND org_id = ?`).get(id, orgId) as { box: string } | undefined
    return row ? this.open(row.box) : undefined
  }

  /** The org's secret document by its name (`GITHUB_TOKEN`), if any. */
  named(orgId: string, name: string | undefined): Doc | undefined {
    return name ? this.store.find('secrets', 'name', name, orgId)[0] : undefined
  }

  /** The value of the org's secret by its name; undefined when there is no such secret or it is empty. */
  valueOf(orgId: string, name: string | undefined): string | undefined {
    const s = this.named(orgId, name)
    return (s && this.reveal(s.id, orgId)) || undefined
  }

  forget(id: string, orgId: string) { this.store.db.prepare(`DELETE FROM secret_values WHERE id = ? AND org_id = ?`).run(id, orgId) }
}
