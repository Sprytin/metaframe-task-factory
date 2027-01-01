import { tr } from './lang.ts'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, rmSync, statSync } from 'node:fs'
import { copyFile, rename, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { Doc, Store } from './store.ts'
import { HttpError } from './auth.ts'
import { hash } from './access.ts'

/**
 * Files of tasks and comments. The bytes lie in `<data>/files/<id>`, what is known of them in a
 * table; a task and a comment hold only `files: [{ id, name, … }]`. A file belongs to one organization from the start, and
 * to one task once a task names it; it goes with the task. It is a stranger's: its type is read from its first bytes, its
 * name is never a path, and only pictures and videos are ever shown, the rest is downloaded.
 */
export interface Attached { id: string; name: string; size: number; type?: string; w?: number; h?: number; frames?: number }
export interface Picture { type: string; data: Buffer }
type Row = { id: string; org_id: string; task_id: string | null; name: string; size: number; type: string | null; w: number | null; h: number | null; frames: number; seconds: number | null }
export const MAX_FILE = 200_000_000, MAX_EACH = 10
const MAX_ORG = 5_000_000_000, DAY = 86_400_000, TICKET = 10 * 60_000
/** What an engine takes as a picture: 5 MB of base64, 8000 px a side. */
const MAX_PICTURE = 3_500_000, MAX_SIDE = 8000, FRAMES = 6
const TOO_BIG = () => tr('server.files.the_file_is_over_200')

/** What the first bytes say: a picture with its size, or a video a browser plays; undefined: just a file. */
export function kindOf(b: Buffer): { type: string; w?: number; h?: number } | undefined {
  const at = (n: number, s: string) => b.length >= n + s.length && b.toString('latin1', n, n + s.length) === s
  if (at(0, '\x89PNG\r\n\x1a\n') && at(12, 'IHDR') && b.length > 24) return { type: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if ((at(0, 'GIF87a') || at(0, 'GIF89a')) && b.length > 10) return { type: 'image/gif', w: b.readUInt16LE(6), h: b.readUInt16LE(8) }
  if (at(0, 'RIFF') && at(8, 'WEBP') && b.length > 30) {
    const type = 'image/webp'
    if (at(12, 'VP8X')) return { type, w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 }
    if (at(12, 'VP8L')) { const n = b.readUInt32LE(21); return { type, w: (n & 0x3fff) + 1, h: (n >>> 14 & 0x3fff) + 1 } }
    if (at(12, 'VP8 ')) return { type, w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }
    return undefined
  }
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) {
    // a JPEG's size is in its frame header (SOFn), after segments that each say how long they are
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
      const m = b[i + 1]
      if (m === 0xff) { i++; continue }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'image/jpeg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }
      i += 2 + b.readUInt16BE(i + 2)
    }
    return undefined
  }
  // an ISO container: a film, not the photos (HEIC, AVIF) and music that use it too
  if (at(4, 'ftyp')) return at(8, 'qt  ') ? { type: 'video/quicktime' } : /^(isom|iso\d|mp4\d|avc1|M4V |MSNV|3gp|dash|mmp4)/.test(b.toString('latin1', 8, 12)) ? { type: 'video/mp4' } : undefined
  if (b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 && b.subarray(0, 64).includes('webm')) return { type: 'video/webm' }
  return undefined
}

const idsOf = (list: unknown): string[] => Array.isArray(list) ? list.map(x => (x as Attached | undefined)?.id).filter((x): x is string => typeof x === 'string') : []
/** Every file a task names, in its description and its thread. */
export const namedIn = (task: Doc): string[] => [...idsOf(task.files), ...(Array.isArray(task.comments) ? task.comments as Array<{ files?: unknown } | undefined> : []).flatMap(c => idsOf(c?.files))]
/** A name to show: the last part of a path, no control characters, not endless. */
// eslint-disable-next-line no-control-regex
const shown = (name: string) => name.split(/[/\\]/).at(-1)!.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(-120) || tr('server.files.file')
export const sizeText = (n: number) => n < 1000 ? tr('shared.files.b', { n }) : n < 1e6 ? tr('shared.files.kb', { round: Math.round(n / 1000) }) : tr('shared.files.mb', { n: (n / 1e6).toFixed(1).replace('.', ',') })
const run = promisify(execFile)

export class Files {
  private store: Store
  private dir: string
  private timer: NodeJS.Timeout
  private shared: boolean   // a server for many organizations: a stranger's video is opened inside the walls or not at all
  constructor(store: Store, dataDir: string, shared = false) {
    this.store = store; this.shared = shared; this.dir = join(dataDir, 'files')
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    store.db.exec(`CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, task_id TEXT, by TEXT, name TEXT NOT NULL, size INTEGER NOT NULL, type TEXT, w INTEGER, h INTEGER, frames INTEGER NOT NULL DEFAULT 0, seconds REAL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS files_task ON files (task_id); CREATE INDEX IF NOT EXISTS files_org ON files (org_id);
      CREATE TABLE IF NOT EXISTS file_tickets (token TEXT PRIMARY KEY, org_id TEXT NOT NULL, by TEXT, file_id TEXT, expires_at INTEGER NOT NULL)`)
    store.onChange(c => {
      if (c.table === 'orgs' && c.op === 'delete') this.drop('org_id = ?', c.id)
      if (c.table !== 'tasks') return
      if (c.op === 'delete') this.drop('task_id = ?', c.id)
      else for (const id of namedIn(c.doc!)) store.db.prepare(`UPDATE files SET task_id = ? WHERE id = ? AND org_id = ? AND task_id IS NULL`).run(c.id, id, c.orgId)
    })
    this.sweep()
    this.timer = setInterval(() => this.sweep(), DAY); this.timer.unref()
  }
  close() { clearInterval(this.timer) }
  private path(id: string, frame?: number) { return join(this.dir, frame === undefined ? id : `${id}.${frame}.jpg`) }
  private drop(where: string, value: string) {
    for (const r of this.store.db.prepare(`DELETE FROM files WHERE ${where} RETURNING id, frames`).all(value) as Array<{ id: string; frames: number }>)
      for (const p of [this.path(r.id), ...Array.from({ length: r.frames }, (_, i) => this.path(r.id, i))]) rmSync(p, { force: true })
  }

  /** Whether the organization may keep this much more. */
  room(orgId: string, size: number) {
    if (size > MAX_FILE) throw new HttpError(413, TOO_BIG())
    if ((this.store.db.prepare(`SELECT coalesce(sum(size), 0) AS n FROM files WHERE org_id = ?`).get(orgId) as { n: number }).n + size > MAX_ORG) throw new HttpError(413, tr('server.files.the_organization_has_run_out'))
  }
  async add(orgId: string, by: string, name: string, from: Readable): Promise<Attached> {
    const id = randomBytes(12).toString('hex'), part = this.path(id) + '.part'
    let size = 0
    try {
      await pipeline(from, async function* (src) { for await (const c of src) { size += c.length; if (size > MAX_FILE) throw new HttpError(413, TOO_BIG()); yield c } }, createWriteStream(part, { mode: 0o600 }))
      if (!size) throw new HttpError(400, tr('shared.files.the_file_is_empty'))
      this.room(orgId, size)
      await rename(part, this.path(id))
    } catch (e) { rmSync(part, { force: true }); throw e instanceof HttpError ? e : new HttpError(400, tr('server.files.the_file_did_not_arrive')) }
    const kind = kindOf(this.head(id, 256 * 1024))
    const film = kind && (kind.type.startsWith('video/') || kind.type === 'image/gif') ? await this.frame(id, kind.type) : undefined
    this.store.db.prepare(`INSERT INTO files (id, org_id, by, name, size, type, w, h, frames, seconds, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, orgId, by, shown(name), size, kind?.type ?? null, kind?.w ?? null, kind?.h ?? null, film?.frames ?? 0, film?.seconds ?? null, Date.now())
    return this.view(this.row(id, orgId)!)
  }
  private head(id: string, n: number): Buffer {
    const fd = openSync(this.path(id), 'r'), b = Buffer.alloc(n)
    try { return b.subarray(0, readSync(fd, b, 0, n, 0)) } finally { closeSync(fd) }
  }

  // ── frames: no model watches a video, so it gets a few pictures of it ──
  private walls: boolean | undefined
  /** ffmpeg reads a stranger's file: where bwrap works it sees that one file, read-only, and no network; what it makes comes out of its stdout. */
  private box(file: string): { cmd: string[]; file: string } {
    const box = (...more: string[]) => ['bwrap', '--ro-bind', '/usr', '/usr', ...['/bin', '/lib', '/lib64', '/etc/alternatives', '/etc/ld.so.cache'].flatMap(p => ['--ro-bind-try', p, p]), '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', ...more, '--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--']
    if (this.walls === undefined) {
      const [bin, ...a] = box()
      try { execFileSync(bin, [...a, 'ffmpeg', '-version'], { stdio: 'ignore', timeout: 10_000 }); this.walls = true } catch { this.walls = false }
    }
    if (this.walls) return { cmd: box('--ro-bind', file, '/in'), file: '/in' }
    if (this.shared) throw new Error('no walls for ffmpeg here')
    return { cmd: [], file }
  }
  private async frame(id: string, type: string): Promise<{ frames: number; seconds: number } | undefined> {
    const input = ['-protocol_whitelist', 'file', '-f', type === 'image/gif' ? 'gif' : type === 'video/webm' ? 'matroska' : 'mov'], until = Date.now() + 30_000
    try {
      const box = this.box(this.path(id))
      const sh = async (cmd: string, ...args: string[]) => { const [bin, ...a] = [...box.cmd, cmd, ...args]; return (await run(bin, a, { timeout: Math.max(1, until - Date.now()), killSignal: 'SIGKILL', maxBuffer: 20_000_000, encoding: 'buffer' })).stdout }
      const last = async (...what: string[]) => Math.max(0, ...(await sh('ffprobe', '-v', 'error', ...input, '-select_streams', 'v:0', ...what, '-of', 'csv=p=0', box.file)).toString().split(/[\s,]+/).map(Number).filter(Number.isFinite))
      // a recording made in a browser does not say how long it is: then the time of its last picture does
      const seconds = await last('-show_entries', 'format=duration') || await last('-show_entries', 'packet=pts_time')
      const n = seconds < 0.1 ? 1 : FRAMES
      if (n === 1 && type === 'image/gif') return undefined   // it does not move: a picture like any other
      let frames = 0
      for (let i = 0; i < n; i++) {
        const jpg = await sh('ffmpeg', '-v', 'error', '-y', ...input, '-ss', ((i + 0.5) * seconds / n).toFixed(3), '-i', box.file, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale='min(1280,iw)':-2`, '-f', 'mjpeg', '-q:v', '4', 'pipe:1')
        if (jpg.length) await writeFile(this.path(id, frames++), jpg, { mode: 0o600 })
      }
      return frames ? { frames, seconds } : undefined
    } catch { for (let i = 0; i < FRAMES; i++) rmSync(this.path(id, i), { force: true }); return undefined }
  }

  private row(id: string, orgId: string) { return this.store.db.prepare(`SELECT * FROM files WHERE id = ? AND org_id = ?`).get(id, orgId) as Row | undefined }
  private view(r: Row): Attached { return { id: r.id, name: r.name, size: r.size, ...(r.type ? { type: r.type } : {}), ...(r.w && r.h ? { w: r.w, h: r.h } : {}), ...(r.frames ? { frames: r.frames } : {}) } }
  get(id: string, orgId: string): Attached & { seconds?: number } | undefined { const r = this.row(id, orgId); return r && { ...this.view(r), ...(r.seconds ? { seconds: r.seconds } : {}) } }
  orgOf(id: string) { return (this.store.db.prepare(`SELECT org_id FROM files WHERE id = ?`).get(id) as { org_id: string } | undefined)?.org_id }
  /** What a model can look at: the picture itself, or the frames of what moves; nothing for any other file. */
  pictures(f: Attached): Picture[] {
    if (f.frames) return Array.from({ length: f.frames }, (_, i) => ({ type: 'image/jpeg', data: readFileSync(this.path(f.id, i)) }))
    return f.type?.startsWith('image/') && f.size <= MAX_PICTURE && Math.max(f.w ?? 0, f.h ?? 0) <= MAX_SIDE && f.w ? [{ type: f.type, data: readFileSync(this.path(f.id)) }] : []
  }
  /** The file as text, when it is one and not too long. */
  text(f: Attached, max: number): string | undefined {
    const b = this.head(f.id, max + 4)
    if (f.type || b.includes(0)) return undefined
    try { const s = new TextDecoder('utf-8', { fatal: true }).decode(b, { stream: true }); return f.size > max ? tr('prompts.files.the_beginning_in_all', { s, size: sizeText(f.size) }) : s } catch { return undefined }
  }

  /** The name of a file's copy in a run's folder. */
  copyName(f: Attached) { return `${f.id.slice(0, 4)}-${f.name.replace(/[^\p{L}\p{N}._-]+/gu, '_')}` }
  /** Copies of these files for a run: what the agent does to them stays there. */
  async lay(ids: string[], orgId: string, to: string) {
    for (const id of new Set(ids)) {
      const f = this.get(id, orgId); if (!f) continue
      mkdirSync(to, { recursive: true, mode: 0o700 })
      const copy = join(to, this.copyName(f))
      if (existsSync(copy)) continue   // laid before: the agent may have changed it
      await copyFile(this.path(id), `${copy}.part`, constants.COPYFILE_FICLONE)
      await rename(`${copy}.part`, copy)   // whole or not there: another machine may be fetching it (server/runtimes.ts)
    }
  }

  /** Of these, the ones this task may have: of its organization, and no other task's. All but the id is the server's own. */
  fit(ids: string[], orgId: string, taskId: string): Attached[] {
    return [...new Set(ids)].slice(0, MAX_EACH).map(id => this.row(id, orgId)).filter(r => !!r).filter(r => !r.task_id || r.task_id === taskId).map(r => this.view(r))
  }
  /** A task as a client wrote it, with only the files it may have. */
  clean(task: Doc, orgId: string): Doc {
    const only = <T extends object>(x: T): T => {
      if (!x || typeof x !== 'object' || !('files' in x)) return x
      const { files, ...rest } = x as T & { files: unknown }, ok = this.fit(idsOf(files), orgId, task.id)
      return (ok.length ? { ...rest, files: ok } : rest) as T
    }
    return { ...only(task), ...(Array.isArray(task.comments) ? { comments: task.comments.map(only) } : {}) }
  }

  /** The file over HTTP: shown only when it is a picture or a video, by parts when asked so (a video needs that). */
  send(req: IncomingMessage, res: ServerResponse, id: string, orgId: string) {
    const f = this.get(id, orgId)
    if (!f || !existsSync(this.path(id))) throw new HttpError(404, tr('server.app.there_is_no_such_file'))
    const head: Record<string, string | number> = { 'content-type': f.type ?? 'application/octet-stream', 'content-disposition': `${f.type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(Buffer.from(f.name).toString()).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`,
      'content-security-policy': `default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox`, 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes' }
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
    let start = 0, end = f.size - 1
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])) } else start = Math.max(0, f.size - Number(m[2]))
      if (start > end) { res.writeHead(416, { 'content-range': `bytes */${f.size}` }); res.end(); return }
      res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${f.size}`, 'content-length': end - start + 1 })
    } else res.writeHead(200, { ...head, 'content-length': f.size })
    pipeline(createReadStream(this.path(id), { start, end }), res).catch(() => { /* the reader went away */ })
  }

  // ── an address for one file, for a program that has no session (MCP `file_upload`, `file_get`) ──
  ticket(orgId: string, by: string, fileId?: string): string {
    const token = randomBytes(24).toString('base64url')
    this.store.db.prepare(`INSERT INTO file_tickets (token, org_id, by, file_id, expires_at) VALUES (?, ?, ?, ?, ?)`).run(hash(token), orgId, by, fileId ?? null, Date.now() + TICKET)
    return token
  }
  holder(token: string) {
    const t = this.store.db.prepare(`SELECT org_id AS orgId, by, file_id AS fileId FROM file_tickets WHERE token = ? AND expires_at > ?`).get(hash(token), Date.now()) as { orgId: string; by: string; fileId: string | null } | undefined
    if (!t) throw new HttpError(404, tr('server.files.the_address_has_been_used'))
    return t
  }
  spend(token: string) { this.store.db.prepare(`DELETE FROM file_tickets WHERE token = ?`).run(hash(token)) }

  /** Files a day old that no task and no manager's chat names (taken off, or never attached), and bytes without a row. */
  sweep(now = Date.now()) {
    this.store.db.prepare(`DELETE FROM file_tickets WHERE expires_at <= ?`).run(now)
    const named = new Map<string, Set<string>>()
    const chat = new Set([...this.store.all('projects'), ...this.store.all('orgs')].flatMap(p => Array.isArray(p.pm) ? (p.pm as Array<{ files?: unknown } | undefined>).flatMap(m => idsOf(m?.files)) : []))
    for (const r of this.store.db.prepare(`SELECT id, task_id FROM files WHERE at < ?`).all(now - DAY) as Array<{ id: string; task_id: string | null }>) {
      if (r.task_id && !named.has(r.task_id)) { const t = this.store.get('tasks', r.task_id); named.set(r.task_id, new Set(t ? namedIn(t) : [])) }
      if (!chat.has(r.id) && (!r.task_id || !named.get(r.task_id)!.has(r.id))) this.drop('id = ?', r.id)
    }
    for (const f of readdirSync(this.dir)) { const p = join(this.dir, f); if (!this.orgOf(f.split('.')[0]) && (statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? now) < now - DAY) rmSync(p, { force: true }) }
  }
}
