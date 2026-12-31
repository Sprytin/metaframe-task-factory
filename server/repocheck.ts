import { tr } from './lang.ts'
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pinGit } from './outward.ts'

/**
 * What a task's repository is, as the runner will see it (server/runner.ts `workspace`): a local folder (git or not)
 * or a remote URL that the server's git can reach. Nobody types it into a form: an agent finds it, and a person corrects
 * it in words, so whatever a task is given passes here first.
 */
export type RepoCheck = { ok: boolean; kind: 'local' | 'remote'; git?: boolean; branch?: string; note: string }

export const REMOTE = /^(https?:\/\/|git@|ssh:\/\/)/

function git(args: string[], timeout: number): Promise<string> {
  return new Promise((ok, fail) => execFile('git', ['-c', 'core.hooksPath=/dev/null', ...args], { timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' } },
    (err, out, errOut) => err ? fail(new Error((errOut || err.message).trim().split('\n').pop() ?? 'git failed')) : ok(out.trim())))
}

const real = (p: string) => { try { return realpathSync(p) } catch { return resolve(p) } }
const under = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith('/') ? dir : dir + '/')

/**
 * Why a local folder cannot be a task's repository, or undefined when it can. The agent's work folder is mounted
 * writable inside its walls (server/sandbox.ts), so a folder that is, holds or sits inside the server's data
 * (secret.key, sdlc.db, other tasks' worktrees) or the server user's home would hand those to the agent.
 */
export function repoRefusal(base: string, dataDir: string): string | undefined {
  const b = real(base), data = real(dataDir), home = real(homedir())
  if (under(b, data) || under(data, b)) return tr('server.repocheck.the_folder_is_the_servers', { base })
  if (under(home, b)) return tr('server.repocheck.the_folder_contains_the_servers', { base })
  return undefined
}

/** The checkout a task's agent made in its folder: the folder itself or the one folder in it that is a checkout. */
export function checkoutIn(dir: string): string | undefined {
  if (existsSync(join(dir, '.git'))) return dir
  let own: string[] = []
  try { own = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && existsSync(join(dir, d.name, '.git'))).map(d => join(dir, d.name)) } catch { /* no folder yet */ }
  return own.length === 1 ? own[0] : undefined
}

/** The repository a checkout came from: a worktree's main folder, or where a clone was cloned from, without a login. */
export async function sourceOf(checkout: string): Promise<string | undefined> {
  if (statSync(join(checkout, '.git')).isFile()) {
    const common = await git(['-C', checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir'], 5_000)
    return basename(common) === '.git' ? dirname(common) : undefined
  }
  return originOf(checkout)
}

/** Where a folder's `origin` points: an address without its login, or a folder. */
export async function originOf(dir: string): Promise<string | undefined> {
  const from = await git(['-C', dir, 'config', '--get', 'remote.origin.url'], 5_000)
  return REMOTE.test(from) ? tidyRepo(from) : from ? resolve(dir, from) : undefined
}

/** A path or an address the way it is kept: `~` opened, no login in the address. */
export const tidyRepo = (raw: string) => raw.trim().replace(/^[«"'`<]+|[»"'`>]+$/g, '').replace(/^~(?=\/|$)/, homedir()).replace(/^(https?:\/\/)[^/@]*@/, '$1')   // i18n: quotes around a path

/** What a repository is called however it is written: an address without its scheme, login and `.git`, a folder without its links. */
export const repoName = (repo: string) => REMOTE.test(repo) ? repo.replace(/^\w+:\/\//, '').replace(/^[^/@]*@/, '').replace(/^([^/:]+):(?!\d+\/)/, '$1/').replace(/(\.git)?\/*$/, '').toLowerCase() : real(repo)

/** One repository under two names: the same folder, or the same origin however its address is written. */
export async function sameRepo(a: string, b: string): Promise<boolean> {
  const names = async (repo: string) => {
    const origin = REMOTE.test(repo) ? undefined : await originOf(repo).catch(() => undefined)
    return [repoName(repo), ...(origin ? [repoName(origin)] : [])]
  }
  const [x, y] = await Promise.all([names(a), names(b)])
  return x.some(n => y.includes(n))
}

/** Git folders near the home whose name has this word: what to offer when a person says a name and not a path. */
export function reposNamed(word: string, from = homedir(), depth = 3): string[] {
  const want = basename(word).replace(/\.git$/, '').toLowerCase()
  const walk = (dir: string, left: number): string[] => {
    let kids: string[] = []
    try { kids = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules').map(d => join(dir, d.name)) } catch { /* not ours to read */ }
    return kids.flatMap(k => existsSync(join(k, '.git')) ? [k] : left > 1 ? walk(k, left - 1) : [])
  }
  return want ? walk(from, depth).filter(p => basename(p).toLowerCase().includes(want)).slice(0, 8) : []
}

/** `shared`: a server for many organizations that runs nothing of theirs on itself (SDLC_MAX_RUNS=0): no folder of its own, no inner address. */
export async function checkRepo(raw: string, dataDir?: string, shared = false): Promise<RepoCheck> {
  const repo = tidyRepo(raw)
  if (REMOTE.test(repo)) {
    let pin: string[] = []
    if (shared) try { pin = await pinGit(repo) } catch (e) { return { ok: false, kind: 'remote', note: (e as Error).message } }
    try {
      const head = await git([...pin, 'ls-remote', '--symref', '--', repo, 'HEAD'], 15_000)
      const branch = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(head)?.[1]
      return { ok: true, kind: 'remote', git: true, branch, note: tr('server.repocheck.available_the_server_will_clone', { branch: !!(branch), branch2: (branch) ? branch : '' }) }
    } catch (e) {
      return { ok: false, kind: 'remote', note: tr('server.repocheck.the_server_cannot_read_it', { eMessage: (e as Error).message.slice(0, 160) }) }
    }
  }
  if (shared) return { ok: false, kind: 'local', note: tr('server.repocheck.the_servers_folders_are_not') }
  const base = isAbsolute(repo) ? repo : resolve(repo)
  if (!isAbsolute(repo) || !existsSync(base)) {
    const near = reposNamed(repo)
    return { ok: false, kind: 'local', note: tr('server.repocheck.the_server_has_no_folder', { repo, nearLength: !!(near.length), near: (near.length) ? near.join(', ') : '' }) }
  }
  if (!statSync(base).isDirectory()) return { ok: false, kind: 'local', note: tr('server.repocheck.is_a_file_not_a', { base }) }
  const refused = dataDir ? repoRefusal(base, dataDir) : undefined
  if (refused) return { ok: false, kind: 'local', note: refused }
  if (!existsSync(join(base, '.git'))) return { ok: true, kind: 'local', git: false, note: tr('server.repocheck.the_folder_exists_but_it') }
  const branch = await git(['-C', base, 'symbolic-ref', '--short', 'HEAD'], 5_000).catch(() => '')
  const commit = await git(['-C', base, 'rev-parse', '--verify', '--quiet', 'HEAD'], 5_000).catch(() => '')
  if (!commit) return { ok: false, kind: 'local', git: true, branch: branch || undefined, note: tr('server.repocheck.the_repository_has_no_commits') }
  return { ok: true, kind: 'local', git: true, branch: branch || undefined, note: tr('server.repocheck.git_repository', { branch: !!(branch), branch2: (branch) ? branch : '' }) }
}
