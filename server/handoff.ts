import { tr } from './lang.ts'
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { BRIEF } from '../src/cycle.ts'
import { gitCommonDir, passEnv, probeArgs, sandboxReady } from './sandbox.ts'

/**
 * What a new session is given instead of a cold, large one. The cache lasts five
 * minutes (`claudeEnv`), so a longer break is paid for anew; within an hour that is still the price of remembering.
 */
export const CACHE_MS = 60 * 60_000
/** A session larger than this, in tokens, is compacted while warm, and not continued once cold: on Opus 70 000 cost $0.59 against $0.10 anew (2026-12-13). */
export const largeTokens = () => Number(process.env.SDLC_COMPACT_TOKENS ?? 60_000)
/** How long after its last request a session is compacted; 0: never. */
export const quietMs = () => Number(process.env.SDLC_COMPACT_MIN ?? 4) * 60_000
/** The life of the cache: a compaction later than this costs six times more. */
export const WARM_MS = 5 * 60_000
/** A diff this long, in characters, still goes whole; of a longer one the `.md` files (the spec) and the list. */
const WHOLE = 20_000
const clip = (s: string) => s.length > WHOLE ? tr('prompts.handoff.cut', { s: s.slice(0, WHOLE) }) : s

type Walls = { dataDir: string; appDir: string }
/** The branch, its commits with their bodies (what was checked, what to look at, the way back) and where it left main: the nearest of the mains there are. A clone is its own main worktree and says nothing. */
async function branchOf(checkout: string, git: ReturnType<typeof gitIn>) {
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD').catch(() => undefined)
  if (!branch) return undefined
  let base = 'HEAD', ahead = Infinity
  for (const main of ['origin/HEAD', 'origin/main', ...(statSync(join(checkout, '.git')).isFile() ? ['main-worktree/HEAD'] : [])]) {
    const at = await git('merge-base', 'HEAD', main).catch(() => '')
    const n = at ? Number(await git('rev-list', '--count', `${at}..HEAD`)) : Infinity
    if (n < ahead) { base = at; ahead = n }
  }
  return { branch, base, commits: base === 'HEAD' ? '' : clip(await git('log', '--no-merges', '--format=%h %s%n%w(0,2,2)%b', '-30', `${base}..HEAD`)) }
}

/** What a step with a session of its own (the release) is told of the work before it: the commits, the files, the way back. */
export async function briefPart(checkout: string, walls: Walls): Promise<string> {
  const git = gitIn(checkout, walls), at = await branchOf(checkout, git)
  if (!at?.commits) return ''
  const [from, to, files, dirty] = await Promise.all([git('rev-parse', '--short', at.base), git('rev-parse', '--short', 'HEAD'), git('diff', '--no-ext-diff', '--no-textconv', '--stat=120', `${at.base}..HEAD`), git('status', '--porcelain')])
  return [BRIEF(), tr('prompts.handoff.branch_last_commit_commits', { branch: at.branch, to, commits: at.commits }), tr('prompts.handoff.what_it_changes', { files: clip(files) }), dirty ? tr('prompts.handoff.not_committed', { dirty: clip(dirty) }) : '',
    tr('prompts.handoff.to_roll_these_commits_back', { from, to })].filter(Boolean).join('\n\n')
}

/** The branch part of the handoff: its commits and what it changes, uncommitted work too. Nothing to say: an empty string. */
export async function branchPart(checkout: string, walls: Walls): Promise<string> {
  const git = gitIn(checkout, walls), at = await branchOf(checkout, git)
  if (!at) return ''
  const { branch, base, commits } = at
  const added = (await git('ls-files', '--others', '--exclude-standard')).split('\n').filter(Boolean)
  const diff = (...args: string[]) => git('diff', '--no-ext-diff', '--no-textconv', ...args)
  let text = ''
  for (const f of added.filter(f => f.endsWith('.md')).slice(0, 10)) text += `${await diff('--no-index', '--', '/dev/null', f)}\n`
  const whole = await diff(base).catch(() => undefined)   // larger than the buffer: as any long one
  if (whole !== undefined && whole.length + text.length <= WHOLE) text += whole
  else text = tr('prompts.handoff.the_rest_by_file_in', { text: clip(text + await diff(base, '--', '*.md').catch(() => '')), base: base.slice(0, 12), clip: clip(await diff('--stat=120', base).catch(() => '')) })
  return [tr('prompts.handoff.branch', { branch }), commits ? tr('prompts.handoff.its_commits', { commits }) : tr('prompts.handoff.it_has_no_commits_of'), added.length ? tr('prompts.handoff.new_files_outside_git', { added: clip(added.join('\n')) }) : '', text.trim() ? tr('prompts.handoff.the_branchs_changes_together_with', { text: text.trim() }) : ''].filter(Boolean).join('\n\n')
}

/** Git in a folder an agent wrote: its config may name programs (a filter), so it runs in the agent's walls when there are any. */
function gitIn(cwd: string, walls: Walls) {
  const env = { ...passEnv(false), GIT_TERMINAL_PROMPT: '0' }, common = gitCommonDir(cwd)
  const bwrap = sandboxReady() ? ['bwrap', ...probeArgs('git', cwd, env, walls).slice(0, -1), ...(common ? ['--ro-bind', common, common] : []), '--', 'git'] : undefined
  return (...args: string[]): Promise<string> => new Promise((ok, fail) => {
    const all = [...(bwrap ?? ['git']), '--no-optional-locks', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args]
    // `diff --no-index` ends with 1 when the files differ
    execFile(all[0], all.slice(1), { cwd, env, timeout: 30_000, maxBuffer: 4_000_000 }, (e, out) => e && !(e.code === 1 && args.includes('--no-index')) ? fail(e) : ok(out.trimEnd()))
  })
}
