/**
 * The skills and MCP servers a person already has on their machine, in the engines' own places.
 * An agent at work there gets those of its engine as they are at that moment: skills by a link, servers by the engine's own
 * settings. The server hears their names and nothing else; texts, addresses and keys stay in these files.
 * A runtime downloads this file, so it imports only Node's own modules and other runtime files.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import type { EngineId } from './runtime-lib.ts'

/** What to put on a machine: a skill (its files, or the one another engine there has) or an MCP server, which comes without keys. */
export type Put = { kind: 'skill'; name: string; files?: Array<{ path: string; text: string }>; from?: EngineId } | { kind: 'mcp'; name: string; command?: string; args?: string[]; url?: string }
type Server = { command?: string; url?: string; type?: string }

const MAX = 300
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
const claudeFile = () => join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json')
const codexDir = () => process.env.CODEX_HOME || join(homedir(), '.codex')
/** Where an engine looks for a person's skills; the first is where a new one goes. */
const homes = (e: EngineId) => e === 'claude-code' ? [join(claudeDir(), 'skills')] : e === 'codex' ? [join(homedir(), '.agents', 'skills'), join(codexDir(), 'skills')] : []
/** No file is an empty one. One that is there and cannot be read throws: taken for empty, it would be written over. */
const read = (f: string) => {
  try { return readFileSync(f, 'utf8') } catch (x) {
    if ((x as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw new Error(`The file ${f} cannot be read, so it must not be changed`)
  }
}
const list = (home: string) => { try { return readdirSync(home).sort() } catch { return [] } }

type Toml = { [key: string]: Toml | string }
const isTable = (x: unknown): x is Toml => !!x && typeof x === 'object'
/** Tables, keys and where they are, enough to know which servers a config.toml has, however they are written: a section, a
 *  dotted key, an inline table. Values stay as raw text. Throws on what is not TOML and on a table or key given twice. */
function toml(text: string): Toml {
  const table = (): Toml => Object.create(null)
  const root = table(), sections = new Set<Toml>(), closed = new Set<Toml>()
  let at = 0, here = root
  const bad = () => new Error('Not TOML')
  const eat = (re: RegExp) => { re.lastIndex = at; const m = re.exec(text); if (m) at = re.lastIndex; return m?.[0] }
  const must = (re: RegExp) => { const x = eat(re); if (x === undefined) throw bad(); return x }
  const space = () => eat(/[ \t]*/y), gap = () => eat(/(?:[ \t\r\n]|#[^\n]*)*/y)
  const key = () => {
    const path: string[] = []
    do {
      space()
      const k = must(/"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[\w-]+/y)
      path.push(k[0] === '"' ? JSON.parse(k) : k[0] === "'" ? k.slice(1, -1) : k)
      space()
    } while (eat(/\./y))
    return path
  }
  const into = (from: Toml, path: string[]) => path.reduce((t, k) => {
    const next = t[k] ??= table()
    if (!isTable(next) || closed.has(next)) throw bad()
    return next
  }, from)
  const pair = (to: Toml) => {
    const path = key(), last = path.pop()!
    must(/=/y); space()
    const t = into(to, path)
    if (last in t) throw bad()
    t[last] = value()
  }
  const value = (): Toml | string => {
    if (eat(/\{/y)) {
      const t = table()
      gap()
      while (!eat(/\}/y)) { pair(t); gap(); if (!eat(/,/y)) { must(/\}/y); break } gap() }
      closed.add(t)
      return t
    }
    const from = at
    if (eat(/\[/y)) {
      gap()
      while (!eat(/\]/y)) { value(); gap(); if (!eat(/,/y)) { must(/\]/y); break } gap() }
      return text.slice(from, at)
    }
    return must(/"""(?:[^\\]|\\[^])*?"{3,5}|'''[^]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[\w+.:-]+(?: \d[\w+.:-]*)?/y)
  }
  for (gap(); at < text.length; gap()) {
    if (eat(/\[\[/y)) { key(); must(/\]\]/y); here = table() }   // a list of tables: no servers there
    else if (eat(/\[/y)) {
      here = into(root, key()); must(/\]/y)
      if (sections.has(here)) throw bad()
      sections.add(here)
    } else pair(here)
    space(); eat(/#[^\n]*/y)
    if (at < text.length) must(/\r?\n/y)
  }
  return root
}
/** Every server in a config.toml, the disabled too. */
const codexServers = (text: string): Toml => { const all = toml(text).mcp_servers ?? {}; if (!isTable(all)) throw new Error('Not a table'); return all }

/** The person's skills for this engine: the name and its folder. */
function skillsOf(e: EngineId): Map<string, string> {
  const all = new Map<string, string>()
  for (const home of homes(e)) for (const n of list(home)) {
    if (n.startsWith('.') || n.length > 80 || all.has(n) || all.size >= MAX) continue
    try { if (statSync(join(home, n, 'SKILL.md')).isFile()) all.set(n, join(home, n)) } catch { /* not a skill */ }
  }
  return all
}
/** The person's MCP servers for this engine. `sdlc` is always the studio's own. */
function serversOf(e: EngineId): Map<string, Server> {
  const all = new Map<string, Server>()
  if (e === 'claude-code') {
    let mine: unknown
    try { mine = JSON.parse(read(claudeFile())).mcpServers } catch { /* none, or a file half written */ }
    for (const [n, s] of Object.entries(mine && typeof mine === 'object' ? mine as Record<string, Server> : {})) {
      // one bad entry in --mcp-config and Claude Code does not start
      if (typeof s?.command === 'string') all.set(n, s); else if (typeof s?.url === 'string') all.set(n, { type: 'http', ...s })
    }
  } else if (e === 'codex') {
    let mine: Toml = {}
    try { mine = codexServers(read(join(codexDir(), 'config.toml'))) } catch { /* Codex does not start with such a file either */ }
    for (const [n, s] of Object.entries(mine)) if (isTable(s) && s.enabled !== 'false') all.set(n, 'command' in s ? { command: 'its own' } : {})
  }
  all.delete('sdlc')
  return all
}
/** The names alone: all that the server hears. */
export const named = (e: EngineId) => ({ skills: [...skillsOf(e).keys()], mcp: [...serversOf(e).keys()].filter(n => n.length <= 80).slice(0, MAX) })

/** Adds the person's own to what the studio sent for a run; of two with one name the person's stays. Returns the engine's arguments. */
export function layOwn(e: EngineId, runDir: string, args: string[]): string[] {
  const home = join(runDir, 'home', e === 'codex' ? '.agents' : '.claude', 'skills')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  for (const [n, dir] of skillsOf(e)) {
    rmSync(join(home, n), { recursive: true, force: true })
    if (e !== 'codex' || dirname(dir) === homes(e)[0]) symlinkSync(dir, join(home, n))   // the rest Codex finds in its CODEX_HOME by itself
  }
  const mine = serversOf(e)
  if (!mine.size) return args
  if (e === 'claude-code') {
    const file = join(runDir, 'mcp.json'), { mcpServers: theirs } = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ mcpServers: { ...theirs, ...Object.fromEntries(mine), ...(theirs.sdlc ? { sdlc: theirs.sdlc } : {}) } }), { mode: 0o600 })
    const at = args.indexOf('--allowedTools') + 1
    return at ? args.with(at, [args[at], ...[...mine.keys()].map(n => `mcp__${n.replace(/[^\w-]/g, '_')}__*`)].join(',')) : args
  }
  // Codex reads its config.toml itself; the studio's server of the same name would mix with it key by key
  const kept: string[] = []
  for (let i = 0; i < args.length; i++) {
    const n = args[i] === '-c' && /^mcp_servers\.([\w-]+)\./.exec(args[i + 1] ?? '')?.[1]
    if (n && mine.has(n)) i++; else kept.push(args[i])
  }
  // without the approval `exec` cancels every call that writes; its HOME is the run's, a server's own is the machine's
  const more = [...mine].filter(([n]) => /^[\w-]+$/.test(n)).flatMap(([n, s]) => ['-c', `mcp_servers.${n}.default_tools_approval_mode="approve"`, ...(s.command ? ['-c', `mcp_servers.${n}.env.HOME=${JSON.stringify(homedir())}`] : [])])
  kept.splice(kept.indexOf('-c'), 0, ...more)
  return kept
}

/** Writes a text in place of a file, whole or not at all; a link stays a link. */
function replace(file: string, text: string) {
  const to = existsSync(file) ? realpathSync(file) : file
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
  writeFileSync(`${to}.sdlc-new`, text, { mode: 0o600 }); renameSync(`${to}.sdlc-new`, to)
}
/** Puts a new skill or server among the person's own. What is there already is never changed. */
export function put(e: EngineId, what: Put) {
  if (!/^[\w-][\w.-]{0,79}$/.test(what.name) || !homes(e).length) throw new Error('This name or engine does not fit')
  if ((what.kind === 'skill' ? skillsOf(e) : serversOf(e)).has(what.name)) throw new Error(`“${what.name}” is already there`)
  if (what.kind === 'skill') {
    const to = join(homes(e)[0], what.name), from = what.from && skillsOf(what.from).get(what.name)
    if (existsSync(to)) throw new Error(`The folder ${what.name} is already there`)
    if (!from && !what.files?.some(f => f.path === 'SKILL.md')) throw new Error(`There is no skill “${what.name}”`)
    mkdirSync(dirname(to), { recursive: true })
    const stage = mkdtempSync(join(dirname(to), '.sdlc-'))
    try {
      if (from) cpSync(realpathSync(from), stage, { recursive: true, dereference: true })
      else for (const f of what.files!) {
        const p = normalize(f.path)
        if (p.startsWith('/') || p.split('/').includes('..')) throw new Error('A file of the skill is outside its folder')
        mkdirSync(dirname(join(stage, p)), { recursive: true }); writeFileSync(join(stage, p), f.text, { mode: f.text.startsWith('#!') ? 0o755 : 0o644 })
      }
      chmodSync(stage, 0o755); renameSync(stage, to)
    } catch (x) { rmSync(stage, { recursive: true, force: true }); throw x }
    return
  }
  if (!what.command === !what.url) throw new Error('A command or an address is needed')
  if (e === 'claude-code') {
    const file = claudeFile(), text = read(file)
    let all: Record<string, any>
    try { all = text.trim() ? JSON.parse(text) : {} } catch { throw new Error('Claude Code’s settings cannot be read, so they must not be changed') }
    // one the list leaves out, with neither a command nor an address
    if (Object.hasOwn(all.mcpServers ?? {}, what.name)) throw new Error(`“${what.name}” is already there`)
    replace(file, JSON.stringify({ ...all, mcpServers: { ...all.mcpServers, [what.name]: what.url ? { type: 'http', url: what.url } : { type: 'stdio', command: what.command, args: what.args ?? [], env: {} } } }, null, 2))
  } else {
    const file = join(codexDir(), 'config.toml'), text = read(file)
    let there: Toml
    try { there = codexServers(text) } catch { throw new Error('Codex’s settings cannot be read, so they must not be changed') }
    // a disabled one is not in the list, yet it is there
    if (Object.hasOwn(there, what.name)) throw new Error(`“${what.name}” is already there, turned off`)
    const next = `${text}${text && !text.endsWith('\n') ? '\n' : ''}\n[mcp_servers.${JSON.stringify(what.name)}]\n${what.url ? `url = ${JSON.stringify(what.url)}` : `command = ${JSON.stringify(what.command)}\nargs = ${JSON.stringify(what.args ?? [])}`}\n`
    // `mcp_servers = { … }` takes no section after it, and Codex does not start with a broken file
    try { codexServers(next) } catch { throw new Error('The MCP servers in Codex’s settings are written on one line, add it yourself') }
    replace(file, next)
  }
}
