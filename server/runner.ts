import { answersIn, asRecord, cause, date, inAll, inLang, isNamed, locale, quoted, rec, said as shown, textLanguage, tr } from './lang.ts'
import { forecast, estimated } from './eta.ts'
import { stayNote, stepOf } from './spent.ts'
import { estimateLine, passed, workOf, type Spent, type StepTime } from '../src/stepTime.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve, isAbsolute } from 'node:path'
import { HttpError } from './auth.ts'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Store, Doc, Change } from './store.ts'
import { arrives } from './store.ts'
import type { Secrets } from './secrets.ts'
import { accountRefusal, engineCommand, laySkills, parseLimitError, sandboxed, startEngine, TurnLog, type Block, type Limits, type EngineRun, type SkillFiles, type McpLaunch, type News, type Running, type SessionTotal, type Turn, veiled } from './engines.ts'
import { moved, pairsOf, type Place, type Runtime, type Runtimes } from './runtimes.ts'
import { alive, ended, keptIn, sweep, type Live } from './outlive.ts'
import { rollout, sizeOf, transcript } from './cost-state.ts'
import type { Connector } from './connectors.ts'
import { passEnv, plantedIn, replant, sweepLogin } from './sandbox.ts'
import { MAX_EACH, namedIn, sizeText, type Attached, type Files, type Picture } from './files.ts'
import { pinGit } from './outward.ts'
import { checkoutIn, checkRepo, REMOTE, repoRefusal, sameRepo, sourceOf, tidyRepo } from './repocheck.ts'
import { CODE_IS, notThese, othersRepo, usedRepos } from './task-repos.ts'
import { copiesIn, copiesMs, dropCopy, isAdmin } from './runtime-lib.ts'
import { byStranger, GUARDED, SAFE_TOOLS } from './strangers.ts'
import { configDirOf, hasLogin, onGoogle, keyEnv, loginEnv, pageLogin, providerOf, REFUSAL_DELAY, refusedAgain, restsUntil, serverLogin, type Sub, type Pool } from './accounts.ts'
import { ANSWERED, askFiles, baseName, callBlock, checklistPart, COLD, COMPACT, NOTHING_SAID, SHOW, cycleRules, findCode, givePart, limitsLine, skillAbout, skillIndex, skillText, stays, stepEnd, takeAsks, takeFileLines, takePick, takeRoute, unsaid, wrongCode, VISIBLE, type Ask, type Go, type Named } from '../src/cycle.ts'
import { taskId } from '../src/keys.ts'
import { startStep } from '../src/start.ts'
import { dateWords, LATER_MAX, type StartAt } from '../src/start-at.ts'
import { acceptance, accepts, byButton, isLook, asksStep, lookAfter, loose, onward, orderedSteps, workStep } from '../src/steps.ts'
import { LEVEL_NAMES, levelOf, levelsOf, priceOf, type Level } from '../src/models.ts'
import { toldOf } from '../src/told.ts'
import { LIMIT_FLOOR, inTurn, nextAccount, slotsOf, spentUntil, stepsAhead, takes, type Taking } from '../src/queue.ts'
import { chosenByPerson, handTo, isJudge, isPerson, leadOf, ledBy, mentions, personFor, pickOf, refName, workerOf, type Person, type Pick as Choice } from '../src/people.ts'
import { addShare, planShare } from './plan-share.ts'
import type { Usage } from './usage.ts'
import { branchPart, briefPart, CACHE_MS, largeTokens, quietMs, WARM_MS } from './handoff.ts'

/**
 * The runner: a task that enters a Шаг whose agent has an engine is worked by that agent. The decision is made on every
 * change of a task's step (a person's drag, an agent's move, a new task created in a step); the owed run is written on
 * the task (`agentRun`) before anything starts, so a restart finds it: an owed run starts, an interrupted one is marked
 * failed and owed again once.
 */
type Node = { id: string; data: { kind: string; person?: string; title: string; agent?: string; prompt?: string; subtitle?: string; skill?: string; disabled?: boolean; fresh?: boolean; pinned?: boolean } }
type Scheme = { nodes: Array<Node & { position: { x: number; y: number } }>; edges: Flow['edges'] }
/** Run tokens are kept hashed: the database alone does not let anyone act as a running agent. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

type RunDoc = Doc & { taskId: string; agent: string; call?: boolean; fresh?: boolean; stepId?: string; status?: string; sessionId?: string; engine?: string; subscriptionId?: string; runtimeId?: string; startedAt?: number; endedAt?: number; askedAt?: number; usd?: number; limitPct?: number; weekPct?: number; total?: SessionTotal; waiting?: boolean; dirs?: string[] /* the folders of its later calls, in `runs/` */; config?: unknown; turns: unknown[]; entries: Array<{ at: number; why: string; took?: string[]; read?: Record<string, number> /* of those, when it read the ones that came at work */; reply?: string /* the message it answers */; told?: string /* the task's text the session was told last: by this prompt, or while it worked (src/told.ts) */; thinking?: string /* the level this call worked at */; news?: true /* this prompt brought a changed one */; compacted?: true /* the session was summed up while it worked */ }> }
type Project = Doc & { orgId: string; key?: string; name: string; prompt?: string }
type Flow = Doc & Taking & { projectId: string; name: string; prompt?: string; nodes: Node[]; edges: Array<{ source: string; target: string }> }
type Task = Doc & {
  projectId: string; flowId: string; key: number; title: string; description?: string; checklist?: Array<{ text: string; done?: boolean }>; stepId: string; state: string
  parentId?: string; autoClose?: boolean; assignee?: string; lead?: string; pick?: Choice; chosenAt?: string; returnTo?: string; sample?: boolean; hold?: boolean; chain?: number; priority?: string; createdAt?: number; came?: Record<string, number>
  startAt?: StartAt   // put off: it starts by itself then
  back?: { step: string; asks?: boolean }   // while it stands on «На мне»: the step it came from, and whether the agent there asked a question
  runtime?: string   // where this task alone is worked, whoever works it: 'server' or a runtime; unset: as its agent
  look?: string   // what a person should look at, while it stands on «Посмотреть»
  costUsd?: number; tokens?: number; workMin?: number; limitPct?: number; weekPct?: number; error?: string
  repo?: string; repoBy?: string; repoNot?: string[]; source?: { channel: string; trigger?: string }; outside?: string   // the code it is about (server/task-repos.ts)
  log?: Array<{ at: number; text: string; by?: string }>
  files?: Attached[]
  comments?: Array<{ id: string; at: number; by: string; via?: string; text: string; to?: string; replyTo?: string; thread?: string /* the message whose thread it is in */; files?: Attached[]; ask?: Ask[] }>
  stepTime?: StepTime
  spent?: Spent
  agentRun?: AgentRun
  calls?: Call[]   // agents called in the thread who answer once the task is free (one run at a time per task)
}
/** Why a queued run has not started: no account free now (limits, key), or every place of its cycle, pool, subscription or the server taken; the board shows it. */
type RunWait = { kind: 'account' | 'slots'; note: string; reason?: 'login' | 'key' | 'limit' | 'unset' | 'engine' | 'slots' | 'sub' | 'cycle' | 'server' | 'offline' | 'paused' | 'gone' | 'nogit' | 'noengine' | 'nologin' | 'runtime' | 'noserver' | 'none' | 'cloud'   // what exactly is missing: the UI words it and gives the button (src/Waiting.tsx)
  agent?: string; subId?: string /* the subscription the reason is about */; until?: number /* limit: when the first one refills */; poolId?: string; subIds?: string[]; runtimeId?: string; runtime?: string /* its name */; at: number
  busy?: number; of?: number; place?: number /* its turn among those waiting for the same number */ }
type AgentRun = { step: string; status: 'queued' | 'running'; wait?: RunWait; runId?: string; runtimeId?: string; retries?: number /* cut short by a crash or a restart */; limits?: number /* by a spent plan */; why?: string; pid?: number; answered?: boolean; resume?: boolean; first?: true /* a person interrupted its run to go on at once: it keeps its place, before the whole queue */; turn?: number /* its turn set by hand (turnTask) */; lost?: string /* the session its engine no longer has */; note?: string /* what the resumed session is told instead of the thread */; seen?: { to: string; look?: string } /* where the reply to `note` goes with no route of its own */; call?: Call & { back: { state: string; agentRun?: AgentRun } } }
/** A run at work, for the server that comes after this one (`run.json` beside its engine's output). Fields are only added; no login is in here, and the agent's secrets only sealed. */
interface Kept {
  taskId: string; docId: string; stepId: string; token: string /* hashed */; runDir: string; started: number
  reply?: string; subId?: string; poolId?: string; entry: number
  base: Base
  engine: Pick<EngineRun, 'engine' | 'cwd' | 'model' | 'maxTurns' | 'budgetUsd' | 'timeoutMs' | 'idleMs' | 'before' | 'resume' | 'transcriptFrom' | 'skills'> & { mcp: string[]; configDir?: string; codexHome?: string }
  planted?: ReturnType<typeof plantedIn>
  secrets?: string   // sealed: the values its journal never shows
  remote?: Place   // it works on another machine
  compact?: true   // no run: the session of this one is being summed up
}
/** What the run's doc had before this call: an answer goes on in the doc of the question. */
interface Base { turns: number; usd: number; limitPct?: number; weekPct?: number }
/** A person's message that names an agent (`@имя`, or a reply under its message): that agent answers it. */
type Call = { agent: string; comment: string; also?: string[] /* earlier messages to it that the same answer covers */ }
type Agent = Doc & { orgId: string; name: string; engine?: string; subscriptionId?: string; model: string; thinking?: string; systemPrompt?: string; skills?: string[]; mcp?: string[]; tools?: string[]
  permissions?: string; isolation?: string; lifetime?: string; secrets?: string[]; contextOff?: string[]; limitsOn?: boolean; maxTurns?: number; budgetUsd?: number; timeoutMin?: number; environment?: string }

/** A connector's field that holds a secret: «Bearer secret:NAME» in a header. */
const KEYED = /^([A-Za-z]+ )?secret:([A-Z0-9_]+)$/
/** The tools a person took away from an agent («Контекст»). */
const toolsOff = (off: string[] = []) => off.flatMap(x => x.startsWith('tool:') ? [x.slice(5)] : [])
/** A login lent to the cloud cannot renew itself: for a run with no end in sight it has to be good for this long at least. */
const LEND_MS = 4 * 3_600_000
const FOREVER = 10 * 365 * 24 * 3_600_000

/** Left of the 5-hour limit, in percent; unknown, or a window that has refilled since it was measured, counts as 100. */
const leftOf = (s: Limits, now: number) => s.limit5h === undefined || (s.reset5hAt !== undefined && s.reset5hAt <= now) ? 100 : s.limit5h
/** Out of limit: 2% or less left in a window that has not refilled yet. */
// a window this full (percent left) counts as spent; SDLC_LIMIT_FLOOR moves it (the e2e runs on an almost spent week)
const FLOOR = Number(process.env.SDLC_LIMIT_FLOOR ?? LIMIT_FLOOR)
const exhausted = (s: Limits, now: number) => spentUntil(s, now, FLOOR) !== undefined

/** Percent left of either window under which a subscription is kept for the work itself: no session is compacted on it. */
const SPARE = 10
/** A compaction that takes longer is given up. */
const COMPACT_MS = 3 * 60_000
const ENGINES = new Set(['claude-code', 'codex', 'antigravity'])
const PERM: Record<string, string> = { get 'read-only'() { return tr('shared.runner.read_only') }, get ask() { return tr('shared.runner.asks') }, get auto() { return tr('shared.runner.auto') }, get bypass() { return tr('shared.runner.no_limits') } }
/** An agent's session: one per task, across every step it works there, or one for everything. A step can ask for a fresh one. */
const lifetimeOf = (agent: Agent, fresh: boolean) => fresh ? tr('shared.runner.new_session') : agent.lifetime === 'static' ? tr('shared.runner.one_for_everything') : tr('server.runner.one_per_task')
const levelName = (l?: string) => LEVEL_NAMES[l as Level] ?? l ?? tr('shared.cycle_draft.none')
const APP_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')

/** A run its account's limit cut short. */
const outOfLimit = (r: RunDoc) => r.status === 'failed' && !!parseLimitError(r.error as string | undefined)
/** Why a step's run starts, when it is not the task's arrival: a person answered, or pressed «Запустить». */
type How = { why?: string; answered?: true; resume?: true; first?: true; note?: string; seen?: { to: string; look?: string } }

export interface RunnerOptions { files: Files; runtimes: Runtimes; lend: Usage['lend']; dataDir: string; apiUrl: string; maxRuns: number; langOf?: (userId?: string) => string | undefined; log?: (s: string) => void }

/** Returns in a row from one step, with no person in between, before the loop stops and the person decides. */
export const RETURN_LIMIT = 3
const CUT = rec('events.runner.the_agents_work_broke_off')
/** The task left the step while its run was at work. */
export const MOVED = rec('events.runner.stopped_the_task_was_moved')
const GONE = rec('events.runner.the_step_is_no_longer')

/** What Claude Code and Codex say when the session to continue is not there (both tried 2026-12-14). */
const LOST = /No conversation found with session ID|no rollout found for thread/i

type Placed = Node & { position: { x: number; y: number } }
/** The steps of a cycle in their order; a scheme made by hand may have none. */
const stepsInOrder = (flow: Flow): Placed[] => Array.isArray(flow.nodes) ? orderedSteps({ nodes: flow.nodes.filter(n => n?.data) as Placed[], edges: flow.edges ?? [] }) : []

export class Runner {
  private queue: string[] = []
  private active = new Map<string, { running: Running; runId: string; step: string; live: string /* its folder's name in `live/` */ }>()
  private clones = new Map<string, Promise<unknown>>()                               // by folder: the clone or fetch under way there
  private starting = new Set<string>()                                       // started, workspace not ready: they hold a slot already
  private assigned = new Map<string, Held>()      // the cycle, account and pool of every run in flight
  private waitNote = new Map<string, string>()                                  // why a queued task has no account, to say it once
  private later = new Map<string, number>()   // tasks put off → when they start
  private clock?: NodeJS.Timeout
  private bootAt = Date.now()
  private ticker?: NodeJS.Timeout
  private ending = new Map<string, Promise<unknown>>()   // cancelled runs whose process has not exited yet, by task
  private byHand = new Set<string>()                     // runs a person stopped, by run doc: they end as «stopped», not failed
  private quiet = new Map<string, NodeJS.Timeout>()      // sessions at rest, by id: when each is compacted
  private compacting = new Map<string, { taskId: string; agent: string; running: Running; done: Promise<void> }>()   // by session
  private stopped = false
  private sweeper?: NodeJS.Timeout
  private sweeping?: Promise<void>
  private copying = new Set<Promise<unknown>>()   // working copies being made: a stop waits for them
  private clearing = new Map<string, Promise<unknown>>()   // working copies being taken away, by task: a start waits
  private leftWhy = new Map<string, string>()              // copies that stay and why, to say it once
  private log: (s: string) => void

  private store: Store
  private secrets: Secrets
  private opts: RunnerOptions
  constructor(store: Store, secrets: Secrets, opts: RunnerOptions) {
    this.store = store; this.secrets = secrets; this.opts = opts
    this.log = opts.log ?? (s => console.log(`[runner] ${s}`))
    store.onChange(c => this.hear(c))
  }

  /** On boot: runs whose engine outlived the server are taken back, owed ones queued, one the machine cut short is failed and owed again once. */
  start() {
    const kept = this.keptRuns(), back = kept.filter(k => !k.compact)
    const live = new Set(kept.map(k => k.token))
    for (const { token } of this.store.db.prepare('SELECT token FROM run_tokens').all() as Array<{ token: string }>) if (!live.has(token)) this.store.db.prepare('DELETE FROM run_tokens WHERE token = ?').run(token)
    const dirs = new Set(kept.flatMap(k => [k.runDir, ...k.engine.skills ? [k.engine.skills] : []].map(d => basename(d)))), runs = join(this.opts.dataDir, 'runs')
    for (const d of existsSync(runs) ? readdirSync(runs) : []) if (!dirs.has(d)) rmSync(join(runs, d), { recursive: true, force: true })
    for (const k of back) try { this.inSpeech(this.store.get('tasks', k.taskId) as Task | undefined, () => this.takeBack(k)) } catch (e) {
      this.log(`run ${k.docId} not taken back: ${(e as Error)?.stack ?? e}`)
      const t = this.store.get('tasks', k.taskId) as Task | undefined
      if (t) this.failTask(t, rec('events.runner.could_not_pick_up_the', { eMessage: cause((e as Error)?.message ?? e) }))
    }
    for (const k of kept) if (k.compact) this.compact(k, this.engineOf(k), true)
    const mine = new Set(back.map(k => k.docId))
    for (const t of this.store.all('tasks') as Task[]) {
      if (t.startAt) this.later.set(t.id, t.startAt.at)
      const r = t.agentRun
      if (!r || r.runId && mine.has(r.runId)) continue
      if (r.status === 'running') {
        if (r.pid && ours(r.pid)) try { process.kill(-r.pid, 'SIGKILL') } catch { /* gone */ }
        if (r.runId) this.finishRunDoc(r.runId, { status: 'failed', error: CUT })
        this.oweAgain(t)
      } else this.enqueue(t.id)
    }
    // moved, and the server was killed before the step was queued
    for (const c of this.store.arrivals()) {
      const t = c.doc as Task | undefined
      if (arrives(c) && t!.agentRun?.step !== t!.stepId) this.hear(c)
      else this.store.arrived(c.id)
    }
    // stopped by a person just before the restart: no task points to it any more
    for (const r of this.store.all('runs') as RunDoc[]) {
      if (r.status === 'running' && !mine.has(r.id)) this.store.patch('runs', r.id, { status: 'stopped', endedAt: lastAt(r) }, 'runner')
      else if (lastAt(r) > Date.now() - WARM_MS) this.rest(r.id)
    }
    this.clock = setInterval(() => this.startDue(), 1000)
    this.clock.unref()
    this.ticker = setInterval(() => this.pump(), 60_000)   // a limit refills with time, not with a change
    this.ticker.unref()
    this.pump()
    this.sweeper = setInterval(() => this.sweepCopies(), copiesMs()); this.sweeper.unref()
    this.sweepCopies()
  }

  /** Whose working copy a folder of this name is no longer needed: the task is finished or deleted, and nobody works on it. */
  copyDone(name: string, orgId?: string): boolean {
    const t = this.copyOwner(name)
    if (!t || orgId && this.store.orgOf('tasks', t.id) !== orgId) return true
    if (t.agentRun || t.calls?.length || this.assigned.has(t.id) || this.active.has(t.id) || this.starting.has(t.id) || this.ending.has(t.id) || [...this.compacting.values()].some(c => c.taskId === t.id)) return false
    return t.stepId === 'done' || t.state === 'done' || this.nodeOf(t)?.data.kind === 'end'
  }
  /** A task whose code turned out to be another one has a second copy, `<id>-<mark>` (`workspace`). */
  private copyOwner(name: string) { return (this.store.get('tasks', name) ?? this.store.get('tasks', name.replace(/-[0-9a-f]{8}$/, ''))) as Task | undefined }

  /** The working copies of finished and deleted tasks go, their branches stay; a task opened again gets its copy from its branch. */
  private sweepCopies() {
    this.sweeping ??= this.clearCopies().catch(e => this.log(`copies: ${(e as Error)?.stack ?? e}`)).finally(() => { this.sweeping = undefined })
  }
  /** Every local repository a copy was made of, kept in the database: a deleted task no longer names its own. */
  private copyBases(add: string[] = []): string[] {
    const row = this.store.db.prepare(`SELECT v FROM meta WHERE k = 'copy_bases'`).get() as { v: string } | undefined
    const had = row ? JSON.parse(row.v) as string[] : [], all = [...new Set([...had, ...add])]
    if (all.length > had.length) this.store.db.prepare(`INSERT INTO meta (k, v) VALUES ('copy_bases', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`).run(JSON.stringify(all))
    return all
  }
  private async clearCopies() {
    const clones = join(this.opts.dataDir, 'repos'), folder = join(this.opts.dataDir, 'worktrees')
    const bases = [...existsSync(clones) ? readdirSync(clones).map(d => join(clones, d)) : [],
      ...this.copyBases((this.store.all('tasks') as Task[]).flatMap(t => t.repo && !REMOTE.test(t.repo) ? [resolve(t.repo)] : []))]
    const seen = new Set<string>(), copies = await copiesIn(folder, bases.filter(b => existsSync(join(b, '.git'))))
    if (this.stopped) return
    // a folder no repository answers for is not touched, and not passed over in silence
    const known = new Set(copies.map(c => basename(c.dir))), lost = 'its repository was not found'
    for (const d of existsSync(folder) ? readdirSync(folder, { withFileTypes: true }) : []) {
      const dir = join(folder, d.name)
      if (!d.isDirectory() || known.has(d.name) || !this.copyDone(d.name) || this.leftWhy.get(dir) === lost) continue
      this.leftWhy.set(dir, lost); this.log(`copy ${d.name} stays: ${lost}`)
      const t = this.copyOwner(d.name), text = `${COPY_STAYS}${cause(lost)}`
      if (t && t.log?.findLast(l => l.text.startsWith(COPY_STAYS))?.text !== text) this.patchTask(t.id, {}, text)
    }
    for (const c of copies) {
      if (this.stopped) return
      const name = basename(c.dir), t = this.copyOwner(name), id = t?.id ?? name
      if (seen.has(c.dir) || !this.copyDone(name)) continue   // one repository may be known by two paths
      seen.add(c.dir)
      const going = dropCopy(c)
      this.clearing.set(id, going)
      const why = await going.finally(() => this.clearing.delete(id))
      if (why ? this.leftWhy.get(c.dir) !== why : true) this.log(`copy ${name} ${why ? `stays: ${why}` : 'taken away'}`)
      if (why) this.leftWhy.set(c.dir, why); else this.leftWhy.delete(c.dir)
      const now = t && this.store.get('tasks', t.id) as Task | undefined
      if (!now) continue
      const last = (start: string) => now.log?.findLast(l => l.text.startsWith(start))?.text
      // the agent may have gone on in a branch of its own: the next copy is made from that one
      const text = why ? `${COPY_STAYS}${cause(why)}` : c.branch && now.repo && await sameRepo(c.base, now.repo) ? `${BRANCH_IS}${c.branch}` : undefined
      if (text && last(why ? COPY_STAYS : BRANCH_IS) !== text) this.store.patch('tasks', now.id, { log: [...(now.log ?? []), { at: Date.now(), text }].slice(-200) }, 'runner')
    }
  }

  private liveDir(id: string) { return join(this.opts.dataDir, 'live', id) }
  private live(k: Pick<Kept, 'runDir' | 'started' | 'remote' | 'engine'>, back?: boolean): Live {
    const id = basename(k.runDir), dir = this.liveDir(id)
    return { dir, runDir: k.runDir, started: k.started, back, ...(k.remote ? { remote: this.opts.runtimes.remote(id, dir, k.runDir, k.remote, k.engine.engine, { timeoutMs: k.engine.timeoutMs, idleMs: k.engine.idleMs ?? 12 * 60_000 }) } : {}) }
  }
  /** The runs the last server left, ended meanwhile or not. One whose end is written already only left its folder. */
  private keptRuns(): Kept[] {
    const out: Kept[] = []
    for (const { dir, run: k } of keptIn<Kept>(this.opts.dataDir)) {
      const doc = k && this.store.get('runs', k.docId)
      if (k && doc && (k.compact || doc.status === 'running')) { out.push(k); continue }
      if (k && !k.remote && alive(this.live(k))) startEngine(this.engineOf(k), this.live(k, true), new TurnLog('', []), () => {}).stop()   // the task was deleted with its runs
      else if (k) sweep(this.live(k))
      rmSync(dir, { recursive: true, force: true })
    }
    return out
  }
  /**
   * Where a session's skills are laid on this server: one folder for a task's agent, so a session continued, or summed up
   * while warm, is given the same one, and its cache holds. Its runs follow each other: each lays them anew and takes them away.
   */
  private skillsHome(orgId: string, taskId: string, agent: string) {
    return join(this.opts.dataDir, 'runs', `skills-${createHash('sha256').update(`${orgId}\n${taskId}\n${agent}`).digest('hex').slice(0, 16)}`)
  }
  private laySkills(home: string, engine: EngineRun['engine'], skills: SkillFiles[]) {
    rmSync(home, { recursive: true, force: true })
    return laySkills(home, engine, skills)
  }
  private engineOf(k: Kept): EngineRun {
    const { mcp, configDir, codexHome, ...e } = k.engine
    return { ...e, ...(k.secrets ? { secrets: JSON.parse(this.secrets.open(k.secrets)) as string[] } : {}), systemPrompt: '', prompt: '', tools: [], readOnly: false, bypass: false, env: { SDLC_RUN_DIR: k.runDir, ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}), ...(codexHome ? { CODEX_HOME: codexHome } : {}) }, mcp: Object.fromEntries(mcp.map(n => [n, { type: 'http', url: '' }])) }
  }
  /** The time of such steps, shown until the agent names its own. */
  private usual(orgId: string, flowId: string, step: string) { const typical = forecast(this.store, orgId, flowId, step)?.typical; return typical ? { typical, eta: typical } : {} }
  /** A run from before this server started: its output is read from the beginning, and it goes on as if nothing happened. */
  private takeBack(k: Kept) {
    const doc = this.store.get('runs', k.docId) as RunDoc, t = this.store.get('tasks', k.taskId) as Task | undefined
    const r = t?.agentRun, owned = r?.status === 'running' && r.runId === k.docId && t!.stepId === k.stepId
    if (owned && !r.call && !t?.stepTime) {
      this.patchTask(k.taskId, { stepTime: { step: k.stepId, since: k.started, active: k.started, work: 0, ...this.usual(String(doc.orgId), String(doc.flowId), k.stepId) } })
    }
    // in this order: an engine that ends between the two has left its code by the time it is gone, so it is never taken for a cut one
    const there = this.live(k), works = alive(there), over = ended(there.dir)
    replant(k.runDir, k.planted)
    const was = (doc.turns as Turn[]).slice(k.base.turns), log = new TurnLog(k.engine.model, was[0]?.input ?? [], k.entry, k.base.turns)
    log.was = was
    const publish = this.publisher(doc, k.base, log, k.taskId, k.subId)
    const account = k.subId ? this.store.get('subscriptions', k.subId) as Sub | undefined : undefined
    const running = startEngine({ ...this.engineOf(k), ...this.telling(k.taskId, doc, k.runDir, k.remote), onLimits: this.limitsTo(account, k.remote?.runtimeId, k.engine.engine) }, this.live(k, true), log, publish)
    this.log(`back ${k.taskId} run=${k.docId} ${over ? 'ended meanwhile' : works ? 'at work' : 'cut short'}`)
    const mine = { flowId: String(t?.flowId ?? doc.flowId), poolId: k.poolId, subId: k.subId, runtimeId: k.remote?.runtimeId }
    this.assigned.set(k.taskId, mine)
    this.active.set(k.taskId, { running, runId: k.docId, step: k.stepId, live: basename(k.runDir) })
    running.changed()
    this.held(t ?? { id: k.taskId, stepId: k.stepId } as Task, mine, this.finish(k, doc, log, running, publish, owned && !over && !works))
    // «Стоп», a move or a deletion came just before the restart
    if (!owned) { if (t?.stepId === k.stepId) this.byHand.add(k.docId); this.cancel(k.taskId, 'stopped before the restart') }
  }
  /**
   * What is new in its task for the agent at work: the text, when it is not the one it was told last, and what people wrote to
   * nobody in particular. Once it has read them its session knows them. The files are laid first, so each stands where the
   * text says. The mark: the text's (src/told.ts), then the ids of the messages.
   */
  private telling(id: string, doc: Doc, runDir: string, away?: Place): Pick<EngineRun, 'news' | 'heard' | 'compacted'> {
    const entry = (doc.entries as RunDoc['entries']).at(-1)!, orgId = String(doc.orgId), dir = join(runDir, 'files')
    const parts = (mark: string) => { const [text, ...ids] = mark.split(' '); return { text, ids } }
    const now = (given: string[]) => {
      const t = this.store.get('tasks', id) as Task | undefined
      if (!t || this.active.get(id)?.runId !== doc.id) return undefined
      const known = given.length ? parts(given.at(-1)!).text : entry.told, had = new Set(given.flatMap(g => parts(g).ids))
      const text = toldOf(t) !== known, said = t.agentRun?.call ? [] : this.unread(t, entry).filter(c => !had.has(c.id))
      return text || said.length ? { t, text, said } : undefined
    }
    return {
      news: async (given): Promise<News | undefined> => {
        const was = now(given)
        if (!was) return undefined
        await this.opts.files.lay([...was.text ? was.t.files ?? [] : [], ...was.said.flatMap(c => c.files ?? [])].map(f => f.id), orgId, dir)
        // what came while they were laid is told after this: its files are not there yet
        const is = now(given), t = is?.t, said = is?.said.filter(c => was.said.some(w => w.id === c.id)) ?? [], project = t && this.store.get('projects', t.projectId) as Project | undefined
        if (!project || !is.text && !said.length) return undefined
        return this.inSpeech(t, () => ({ told: [toldOf(t), ...said.map(c => c.id)].join(' '), text: moved(this.illustrate([
          is.text ? tr('prompts.runner.the_task_was_changed_while', { illustrateText: textOf(taskId(project, t), t) }) : '',
          said.length ? tr('prompts.runner.people_wrote_while', { said: linesOf(this.people(orgId), said) }) : '',
          tr('prompts.runner.take_it_into_account') ].filter(Boolean).join('\n\n---\n\n'), orgId, dir, 0).text, away ? pairsOf(runDir, away) : []) }))
      },
      compacted: () => { entry.compacted = true },
      heard: mark => {
        const { text, ids } = parts(mark), fresh = ids.filter(c => !entry.took?.includes(c))
        if (entry.told === text && !fresh.length) return false
        entry.told = text
        if (fresh.length) { entry.took = [...entry.took ?? [], ...fresh]; entry.read = { ...entry.read, ...Object.fromEntries(fresh.map(c => [c, Date.now()])) } }
        return true
      },
    }
  }
  /** What people wrote to nobody in particular since the run's agent was last given the thread (a reply or an @name is a call of its own). */
  private unread(t: Task, entry?: RunDoc['entries'][number]) {
    return (t.comments ?? []).filter(c => isPerson(c.by) && c.at > (Number(entry?.at) || 0) && !entry?.took?.includes(c.id) && !this.calledIn(t, [c]).length)
  }
  private oweAgain(t: Task) {
    const r = t.agentRun!, retries = (r.retries ?? 0) + 1
    if (retries > 1) {
      if (r.call) this.endCall(t, {}, rec('events.runner.will_not_answer_its_work', { agent: r.call.agent }), 'runner')
      else this.failTask(t, rec('events.runner.the_agents_work_broke_off_2'))
      return
    }
    this.patchTask(t.id, { agentRun: { ...r, status: 'queued', runId: undefined, runtimeId: undefined, pid: undefined, retries }, state: 'queued' }, rec('events.runner.the_agents_work_broke_off_3')); this.enqueue(t.id)
  }

  /** The server goes, the engines stay at work for the next one (`runs`: they are stopped too, and owed again). */
  async stop(runs = false) {
    this.stopped = true
    if (this.ticker) clearInterval(this.ticker)
    if (this.clock) clearInterval(this.clock)
    clearInterval(this.sweeper)
    await this.sweeping   // a copy half taken away would look like edits
    // the next server would find a copy half made, or make the same one at the same time; the service manager gives 15 s in all
    if (this.copying.size) await Promise.race([Promise.allSettled(this.copying), new Promise(r => setTimeout(r, 8000).unref())])
    for (const timer of this.quiet.values()) clearTimeout(timer)
    const all = [...this.active.values(), ...this.compacting.values()]
    if (!runs) { for (const { running } of all) running.leave(); return }
    for (const { running } of all) running.stop(4_000)
    await Promise.race([Promise.all(all.map(a => a.running.done)), new Promise(r => setTimeout(r, 5000))])
  }

  /** The runs from their start to the last write about them. */
  get activeCount() { return this.assigned.size }
  /** No run going, starting or ending. */
  get idle() { return !this.active.size && !this.starting.size && !this.ending.size }

  /** What a change asks for is queued as microtasks; the mark of an arrival goes after them. */
  private hear(c: Change) {
    this.onChange(c)
    if (arrives(c)) queueMicrotask(() => this.store.arrived(c.id))
  }
  private onChange(c: Change) {
    if (c.table === 'flows' && c.doc && Array.isArray(c.doc.nodes)) queueMicrotask(() => this.backFromGone(c.id))
    if (c.table === 'runtimes' && c.op === 'put' && c.prev && !!c.prev.online !== !!c.doc!.online) for (const [id, a] of this.assigned) if (a.runtimeId === c.id && this.active.has(id))
      this.patchTask(id, {}, c.doc!.online ? rec('events.runner.runtime_is_online_again', { docName: c.doc!.name }) : rec('events.runner.no_connection_to_the_runtime', { docName: c.doc!.name }))
    if ((c.table === 'orgs' || c.table === 'runtimes' || c.table === 'subscriptions' || c.table === 'pools' || c.table === 'secrets' || c.table === 'agents' || c.table === 'flows') && c.origin !== 'runner' && this.queue.length) { queueMicrotask(() => this.pump()); return }
    if (c.table !== 'tasks') return
    if (c.op === 'delete') { this.later.delete(c.id); this.cancel(c.id, rec('events.news.the_task_was_deleted')); queueMicrotask(() => this.pump()); return }
    const t = c.doc as Task, prev = c.prev as Task | undefined
    if (t.startAt) this.later.set(t.id, t.startAt.at); else this.later.delete(t.id)
    // it has started or ended some other way; an agent only answering in the thread leaves the time as it is
    if (t.startAt && (t.agentRun && !t.agentRun.call || t.stepId === 'done')) queueMicrotask(() => { if ((this.store.get('tasks', t.id) as Task | undefined)?.startAt) this.patchTask(t.id, { startAt: undefined }) })
    // the agent at work gets the new text and what people wrote; a message may be taken back too
    const people = (x: Task) => (x.comments ?? []).filter(m => isPerson(m.by)).map(m => m.id).join()
    if (prev && (toldOf(prev) !== toldOf(t) || people(prev) !== people(t))) this.active.get(t.id)?.running.changed()
    if (this.queue.length && prev && (prev.priority !== t.priority || prev.agentRun && !t.agentRun)) queueMicrotask(() => this.pump())   // the turns of the others change
    if (c.origin === 'import' || c.origin === 'runner' && !c.moved) return
    if (prev && prev.stepId === t.stepId && c.origin !== 'agent' && c.origin !== 'runner' && (t.comments?.length ?? 0) > (prev.comments?.length ?? 0)) {
      const had = new Set((prev.comments ?? []).map(x => x.id))
      const said = (t.comments ?? []).filter(x => !had.has(x.id))
      const called = this.calledIn(t, said)
      // the agent waiting on this step for an answer takes it, mentioned or not; any other agent named answers on its own
      const waiter = t.state === 'waiting' && !this.active.has(t.id) ? this.waitingRun(t) : undefined
      const rest = called.filter(x => x.agent !== waiter?.agent)
      if (rest.length) queueMicrotask(() => this.addCalls(t.id, rest))
      if (waiter && (called.length === 0 || called.length > rest.length)) queueMicrotask(() => { this.goBack(t.id); this.safely(t.id, { answered: true, why: rec('events.runner.an_answer_came_in_the') }) })
      if (waiter || rest.length) return
    }
    // «Повторить» on a failed task: a person set it back to queued in the same step, so the step runs again
    if (prev && prev.stepId === t.stepId && prev.state === 'failed' && t.state === 'queued' && c.origin !== 'agent') { queueMicrotask(() => this.safely(t.id)); return }
    if (prev && prev.stepId === t.stepId && (prev.assignee !== t.assignee || pickOf(prev)?.level !== pickOf(t)?.level) && t.agentRun && !t.agentRun.call) { queueMicrotask(() => this.reassign(t.id, prev)); return }
    if (prev && prev.stepId === t.stepId && prev.runtime !== t.runtime && t.agentRun) { queueMicrotask(() => this.replace(t.id)); return }
    // given to a person: it stands on «На мне», when the cycle has that step
    if (isPerson(t.assignee) && !t.agentRun && !t.sample && prev?.assignee !== t.assignee && (!prev || prev.stepId === t.stepId)) { queueMicrotask(() => { if (!this.toPerson(t.id) && !prev && !t.hold) this.safely(t.id) }); return }
    if (prev ? prev.stepId === t.stepId : t.sample || t.hold) return   // created: samples and agents' tasks wait for a person to move them
    // the task left the step an agent is working in: that run stops
    const act = this.active.get(t.id)
    if (act && act.step !== t.stepId) this.cancel(t.id, rec('events.runner.the_task_was_moved_the'))
    queueMicrotask(() => this.safely(t.id, prev && this.crossed(t.id, prev, c.origin === 'runner')))
  }

  private asksIn(t: Task): Node | undefined {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined
    return flow && Array.isArray(flow.nodes) && Array.isArray(flow.edges) ? asksStep(flow) : undefined
  }
  /** What puts a task of this step on «На мне»; nothing when the cycle has no such step: then it waits where it is. */
  private onAsks(t: Task, step: string, asks: boolean): Partial<Task> {
    const to = this.asksIn(t), from = (this.store.get('flows', t.flowId) as Flow | undefined)?.nodes.find(n => n.id === step)
    return to && from && from.id !== to.id && from.data.kind !== 'end' ? { stepId: to.id, back: { step, ...(asks ? { asks } : {}) } } : {}
  }
  private toPerson(id: string): boolean {
    const t = this.store.get('tasks', id) as Task | undefined
    const go = t && !t.agentRun && isPerson(t.assignee) && this.nodeOf(t)?.data.kind !== 'human' ? this.onAsks(t, t.stepId, t.state === 'waiting' && !!this.waitingRun(t)) : {}
    if (go.stepId) this.patchTask(id, { ...go, state: 'waiting' }, rec('events.runner.the_task_went_to_the', { dataTitle: this.asksIn(t!)!.data.title }))
    return !!go.stepId
  }
  /** Off «На мне» to the step it came from, the agents' again; what starts there is the caller's. */
  private goBack(id: string) {
    const t = this.store.get('tasks', id) as Task | undefined, flow = t && this.store.get('flows', t.flowId) as Flow | undefined
    if (!t?.back || !flow) return
    const step = flow.nodes.find(n => n.id === t.back!.step) ?? workStep(flow as unknown as Parameters<typeof workStep>[0], t.came) as Node | undefined
    this.patchTask(id, { ...(step ? { stepId: step.id } : {}), back: undefined, ...(t.back.asks ? {} : { state: 'queued' }), assignee: leadOf(t), lead: undefined }, step && rec('events.runner.the_task_came_back_to', { dataTitle: step.data.title }))
  }
  /** A task carried onto «На мне» remembers its step; one carried off it is the agents' again: back on its step the agent that asked goes on. */
  private crossed(id: string, prev: Task, noted: boolean): How {
    const t = this.store.get('tasks', id) as Task | undefined, asks = t && this.asksIn(t)?.id
    if (!t) return {}
    const last = t.log?.at(-1), before = prev.log?.at(-1), note = noted || t.stepId === stepOf(prev) ? '' : stayNote(prev, Date.now())
    if (note && last && (!before || last.at !== before.at || last.text !== before.text)) last.text += note
    // A manual move cancels the run, so its eventual exit cannot close this interval.
    if (note || t.stepTime?.step === prev.stepId) this.patchTask(id, { ...(t.stepTime?.step === prev.stepId ? { stepTime: undefined } : {}), log: t.log })
    if (t.stepId === asks) { if (!t.back) this.patchTask(id, { back: this.onAsks(t, prev.stepId, prev.state === 'waiting' && !!this.waitingRun(prev)).back }); return {} }
    if (!prev.back && prev.stepId !== asks) return {}
    const kind = this.nodeOf(t)?.data.kind
    this.patchTask(id, { back: undefined, ...(kind === 'step' || kind === 'trigger' ? { assignee: leadOf(t), lead: undefined } : {}) })
    return prev.back?.asks && prev.back.step === t.stepId ? { answered: true } : {}
  }
  /** «На мне» was taken out of the scheme: its tasks wait where they came from, and nothing starts. */
  private backFromGone(flowId: string) {
    const flow = this.store.get('flows', flowId) as Flow | undefined, orgId = this.store.orgOf('flows', flowId)
    if (!flow || !orgId || !Array.isArray(flow.nodes)) return
    const has = (id: string) => flow.nodes.some(n => n.id === id)
    for (const t of this.store.find('tasks', 'flowId', flowId, orgId) as Task[]) if (t.back && !has(t.stepId) && has(t.back.step))
      this.patchTask(t.id, { stepId: t.back.step, back: undefined, ...(t.back.asks ? {} : { state: 'queued' }) }, rec('events.runner.the_step_where_the_task'))
  }

  /** The step a task stands on; none when its cycle is malformed. */
  private nodeOf(t: Task): Node | undefined {
    const nodes = (this.store.get('flows', t.flowId) as Flow | undefined)?.nodes
    return Array.isArray(nodes) ? nodes.find(n => n?.id === t.stepId && n.data && typeof n.data === 'object') : undefined
  }

  /** The assignee was changed while an agent has the step: another agent starts the step anew, a person stops the work. */
  private reassign(id: string, prev: Task) {
    const t = this.store.get('tasks', id) as Task | undefined, flow = t && this.store.get('flows', t.flowId) as Flow | undefined
    const node = t && this.nodeOf(t)
    if (!t?.agentRun || t.agentRun.call || !flow || !node) return
    if (isPerson(t.assignee)) { this.stopTask(id); this.toPerson(id); return }
    const now = this.agentFor(flow, node, t)
    const same = now?.name === this.agentFor(flow, node, prev)?.name
    if (same && this.levelFor(now, t) === this.levelFor(now, prev)) return
    const act = this.active.get(id)
    if (act) this.byHand.add(act.runId)
    this.cancel(id, 'another assignee')
    this.waitNote.delete(id)
    const first = act ? true : t.agentRun.first
    this.safely(id, same ? { first, why: rec('events.runner.thinking_level_is_now', { levelFor: levelName(this.levelFor(now, t)) }), resume: true } : { first, why: rec('events.runner.assignee_is_now', { nowName: now?.name ?? rec('events.runner.the_steps_agent') }) })
  }

  /**
   * Another runtime was chosen on the task, «Выполнить здесь» too: the run starts anew there, from the code that is here. A
   * machine that is away is not waited for: what it does meanwhile no longer goes into the task.
   */
  private replace(id: string) {
    const t = this.store.get('tasks', id) as Task | undefined, r = t?.agentRun, agent = t && this.agentOn(t)
    if (!t || !r || !agent) return
    const to = this.whereOf(t, agent)
    if (r.status === 'running' && (r.runtimeId ?? 'server') === to) return
    const act = this.active.get(id)
    if (act) { this.byHand.add(act.runId); if (r.runtimeId && !this.opts.runtimes.online(r.runtimeId)) this.opts.runtimes.drop(act.live) }
    this.cancel(id, 'another runtime'); this.waitNote.delete(id)
    this.patchTask(id, { agentRun: { ...r, status: 'queued', first: act ? true : r.first, wait: undefined, runId: undefined, runtimeId: undefined, pid: undefined }, state: act || r.first ? 'running' : 'queued' },
      rec('events.runner.runs', { to: !!(to === 'server'), getName: !(to === 'server') ? this.opts.runtimes.get(to, agent.orgId)?.name ?? to : '', act: !!(act) }))
    this.enqueue(id); this.pump()
  }

  /**
   * Where the run is and the organization's other machines: an agent that needs the person's files, programs or settings
   * moves its task there itself.
   */
  private placesPart(orgId: string, at?: Runtime): string {
    const others = (this.store.list('runtimes', [orgId]) as Runtime[]).filter(r => r.root && r.id !== at?.id)
    const names = [...at && this.opts.maxRuns ? ['server'] : [], ...others.map(r => tr('prompts.runner.id', { rName: r.name, rId: r.id, online: !!(this.opts.runtimes.online(r.id)) }))]
    if (!names.length) return ''
    return tr('prompts.runner.you_are_working_on_other', { atName: at?.name ?? tr('shared.runner.this_computer'), names: names.join(', ') })
  }

  /** A malformed cycle or task fails that task, never the server. */
  private safely(taskId: string, how: How = {}) {
    try { this.evaluate(taskId, 0, how) } catch (e) {
      this.log(`evaluate ${taskId} failed: ${(e as Error)?.stack ?? e}`)
      const t = this.store.get('tasks', taskId) as Task | undefined
      try { if (t) this.failTask(t, rec('events.runner.could_not_work_out_the', { eMessage: cause((e as Error)?.message ?? e) })) } catch { /* nothing more to do */ }
    }
  }

  /** What the step a task now stands in asks for. */
  evaluate(taskId: string, hops = 0, how: How = {}) {
    const t = this.store.get('tasks', taskId) as Task | undefined
    if (!t || hops > 20) return
    let flow = this.store.get('flows', t.flowId) as Flow | undefined
    if (flow && (!Array.isArray(flow.nodes) || !Array.isArray(flow.edges))) flow = undefined
    const node = flow?.nodes.find(n => n.id === t.stepId && n.data && typeof n.data === 'object')
    if (!flow || !node || t.stepId === 'done' || node.data.kind === 'end') {
      if (t.agentRun || t.state === 'running') this.patchTask(t.id, { agentRun: undefined, state: 'queued' })
      if (t.stepId === 'done') this.closeParents(t)
      return
    }
    if (node.data.kind === 'human') { this.patchTask(t.id, { agentRun: undefined, state: 'waiting', ...handTo(t, this.personFor(t, node)) }); return }
    if (node.data.kind === 'trigger') { if (t.agentRun || t.state === 'running') this.patchTask(t.id, { agentRun: undefined, state: 'queued' }); return }
    if (node.data.disabled) {
      // the first step that is on, in one move: a move per step would each be evaluated anew, and a ring of steps that are off never ends
      const off = new Map([[node.id, node.data.title]])
      let next = this.nextOf(flow, node.id)
      for (let n = flow.nodes.find(x => x.id === next); n?.data?.disabled; n = flow.nodes.find(x => x.id === next)) {
        if (off.has(n.id)) { this.failTask(t, rec('events.runner.all_further_steps_are_off')); return }
        off.set(n.id, n.data.title); next = this.nextOf(flow, n.id)
      }
      const names = [...off.values()].map(x => asRecord(() => quoted(x))).join(', ')
      this.moveTask(t.id, next, off.size > 1 ? rec('events.runner.steps_are_off_the_task', { names }) : rec('events.runner.step_is_off_the_task', { names }))
      return
    }
    // a person sent it elsewhere instead: there is nothing to choose again
    if (t.returnTo && t.stepId !== t.chosenAt) { this.patchTask(t.id, { returnTo: undefined }); this.evaluate(t.id, hops + 1, how); return }
    const agent = this.agentFor(flow, node, t)
    // the chosen agent stays the executor on a pinned step too; one that is gone is no choice
    const lead = this.agentNamed(String(this.store.orgOf('tasks', t.id) ?? ''), leadOf(t) ?? '')?.name
    if (!agent || !ENGINES.has(agent.engine ?? '')) {
      // nobody to run it: the task waits in the step for a person to move it
      this.patchTask(t.id, { agentRun: undefined, state: 'queued', ...(isPerson(t.assignee) ? { lead } : { assignee: lead }) },
        agent && !ENGINES.has(agent.engine ?? '') ? rec('events.runner.the_agent_has_no_engine', { agentName: agent.name }) : undefined)
      return
    }
    const stepTime = how.answered && t.stepTime?.step === node.id ? t.stepTime : { step: node.id, since: Date.now(), work: 0 }
    this.patchTask(t.id, { stepTime, came: { [node.id]: Date.now(), ...t.came }, agentRun: { step: node.id, status: 'queued', why: rec('events.runner.the_task_came_to_the', { dataTitle: node.data.title }), ...how }, state: how.first ? 'running' : 'queued', error: undefined, assignee: lead, lead: undefined })
    this.enqueue(t.id)
    this.pump()
  }

  private enqueue(id: string) { if (!this.queue.includes(id) && !this.active.has(id)) this.queue.push(id) }

  private people(orgId: string): Person[] { return this.store.list('people', [orgId]) as unknown as Person[] }
  /** The person a task waits for, now that it needs one. */
  private personFor(t: Task, node: Node): string | undefined { return personFor(t, node, this.people(this.store.orgOf('tasks', t.id) ?? '')) }
  /** Everyone a text addresses with «@имя»: agents by name, people by id. */
  private mentioned(orgId: string, text: string): string[] {
    return mentions(text, [...this.people(orgId).filter(p => !p.left).map(p => ({ ref: p.userId, name: p.name })), ...(this.store.list('agents', [orgId]) as Agent[]).map(a => ({ ref: a.name, name: a.name }))]).map(m => m.ref)
  }

  /**
   * The agents the new comments call: `to` (a reply under an agent's message) or an `@имя` of an agent of the org. A
   * person's message for nobody, where no agent has the step, calls the one who led the task.
   */
  private calledIn(t: Task, said: NonNullable<Task['comments']>): Call[] {
    if (t.sample) return []
    const orgId = String(this.store.get('projects', t.projectId)?.orgId ?? '')
    const agents = (this.store.list('agents', [orgId]) as Agent[]).filter(a => ENGINES.has(a.engine ?? '')), names = new Set(agents.map(a => a.name))
    const out: Call[] = []
    for (const c of said) {
      const all = [c.to, ...this.mentioned(orgId, c.text)].filter((n): n is string => !!n && (names.has(n) || isPerson(n)))
      const lead = !all.length && isPerson(c.by) && !c.via ? this.leadWithoutStep(t, orgId, agents) : undefined
      const named = lead ? [lead] : all.filter(n => names.has(n))
      for (const agent of new Set(named)) out.push({ agent, comment: c.id })
    }
    return out
  }

  /** Who led a task that stands where no agent works: «Завершено», a person's step. */
  private leadWithoutStep(t: Task, orgId: string, agents: Agent[]): string | undefined {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined, node = this.nodeOf(t)
    if (!flow || node?.data.kind === 'step' && !node.data.disabled && agents.some(a => a.name === this.agentFor(flow, node, t)?.name)) return undefined
    // the one whose question stands on «На мне» takes the answer, a checker too
    const asked = t.back?.asks ? this.waitingRun(t)?.agent : undefined
    return asked ?? ledBy(t, this.runsOf(t.id, orgId) as Array<RunDoc & { startedAt: number }>, stepsInOrder(flow), agents)
  }

  /**
   * What an agent called into the thread may do. A checker only advises. Where no agent has the step, the one who
   * led the task, or a checker for it, may send it back to `redo`: the first step of its work, so the checks follow again.
   */
  private callPart(t: Task, orgId: string, agent: string): { redo?: { id: string; title: string; agent: string }; judge?: boolean } {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined, agents = this.store.list('agents', [orgId]) as Agent[]
    if (!flow || !Array.isArray(flow.nodes)) return {}
    const nodes = stepsInOrder(flow), runs = this.runsOf(t.id, orgId).filter(r => !r.call)
    const doer = ledBy(t, runs as Array<RunDoc & { startedAt: number }>, nodes, agents), judge = agent !== doer && isJudge(agent, nodes, agents)
    if (!judge && agent !== doer || t.back?.asks || !this.leadWithoutStep(t, orgId, agents)) return { judge }
    const mine = new Set(runs.filter(r => r.agent === doer).map(r => r.stepId)), edges = flow.edges ?? []
    // an answer in the thread moves the run it continues to the step the task stood on, so the cycle is asked too whose steps they are
    const to = workStep({ nodes: nodes.filter(n => n.data.kind === 'step' && (mine.has(n.id) || this.agentFor(flow, n, t)?.name === doer)), edges }, t.came) ?? workStep({ nodes, edges }, t.came)
    return { judge, ...(to ? { redo: { id: to.id, title: to.data.title, agent: doer! } } : {}) }
  }

  /** Where a person's word in the thread may take the task from their own step. */
  private goPart(t: Task): Go | undefined {
    const flow = this.store.get('flows', t.flowId) as unknown as Scheme | undefined, node = this.nodeOf(t)
    if (!flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges) || !node || node.data.kind !== 'human' || node.data.disabled || loose(flow, node.id)) return undefined
    const id = onward(flow, node.id), to = flow.nodes.find(n => n.id === id)
    return { id, title: !to || to.data.kind === 'end' ? tr('shared.flow_edit.done') : to.data.title, about: node.data.subtitle, button: accepts(flow, node.id) ? tr('shared.runner.accept') : tr('shared.runner.confirm'), only: byButton(flow, node.id) }
  }

  /** How many times this step has sent the task back since a person last wrote in its thread. */
  private returnsInARow(t: Task, stepId: string, orgId: string): number {
    const agents = new Set((this.store.list('agents', [orgId]) as Agent[]).map(a => a.name))
    const since = Math.max(0, ...(t.comments ?? []).filter(c => !agents.has(c.by)).map(c => Number(c.at) || 0))
    return this.runsOf(t.id, orgId).filter(r => !r.call && r.stepId === stepId && r.status === 'returned' && Number(r.startedAt) > since).length
  }

  /** The run that asked a person a question on the task's current step and waits for the answer. */
  private waitingRun(t: Task): RunDoc | undefined {
    const orgId = String(this.store.get('projects', t.projectId)?.orgId ?? ''), step = t.back ? t.back.asks && t.back.step : t.stepId
    return this.runsOf(t.id, orgId).find(r => !r.call && r.stepId === step && r.waiting)
  }

  /**
   * «Запустить» after «Стоп», or a limit that is there again: the run cut short on this step, when there is a session with work
   * in it to go on with. Tries the limit ended before they did anything are passed over.
   */
  private stoppedRun(t: Task, agent: Agent, orgId: string): RunDoc | undefined {
    if (!t.agentRun?.resume) return undefined
    const idle = (r: RunDoc) => outOfLimit(r) && !(r.turns as Array<{ output?: unknown[] }>).some(x => x.output?.length)
    const last = this.runsOf(t.id, orgId).find(r => !r.call && r.stepId === t.stepId && !idle(r))
    return last && (last.status === 'stopped' || outOfLimit(last)) && last.sessionId && (last.turns as Array<{ output?: unknown[] }>).some(x => x.output?.length) && last.agent === agent.name && last.engine === agent.engine ? last : undefined
  }

  /**
   * «Запустить» on a task's card: the agent of
   * its step works it now; on a step with no agent the task first goes to the next step that has one (src/start.ts).
   */
  startTask(id: string, chain?: number, why = rec('events.runner.started_by_hand')): { ok: boolean; error?: string } {
    const asked = (this.store.get('tasks', id) as Task | undefined)?.back?.asks
    this.goBack(id)
    const t = this.store.get('tasks', id) as Task | undefined
    const flow = t && this.store.get('flows', t.flowId) as Flow | undefined
    if (!t || !flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges)) return { ok: false, error: tr('server.runner.the_cycle_this_task_follows') }
    if (t.agentRun) return { ok: false, error: tr('server.runner.the_task_is_already_in') }
    const step = startStep(flow.nodes, flow.edges, t.stepId, n => ENGINES.has(this.agentFor(flow, n, t)?.engine ?? ''))
    if (!step) return { ok: false, error: tr('server.runner.there_is_no_further_step') }
    if (t.hold || t.startAt || t.chain !== chain) this.patchTask(id, { hold: undefined, startAt: undefined, chain })   // a person's start counts from zero
    if (step.id !== t.stepId) this.moveTask(id, step.id, rec('events.runner.step', { why, dataTitle: step.data.title }))
    else {
      this.patchTask(id, {}, why)
      this.safely(id, { why, ...(asked || t.state === 'waiting' ? { answered: true } : t.state === 'stopped' ? { resume: true } : {}) })
    }
    return { ok: true }
  }

  /** «Запустить позже»: puts the start off until `at`, moves it, or with null takes it back. */
  laterTask(id: string, at: number | null, { chain, tz, ...who }: Omit<StartAt, 'at'> & { via?: string; for?: string } = {}): { ok: boolean; error?: string } {
    const t = this.store.get('tasks', id) as Task | undefined, flow = t && this.store.get('flows', t.flowId) as Flow | undefined
    if (!t || !flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges)) return { ok: false, error: tr('server.runner.the_cycle_this_task_follows') }
    const log = (text: string) => ({ log: [...(t.log ?? []), { at: Date.now(), text, ...who }].slice(-200) })
    if (at === null) {
      if (!t.startAt) return { ok: false, error: tr('server.runner.the_start_is_not_delayed') }
      this.patchTask(id, { startAt: undefined, ...log(rec('events.runner.cancelled_the_delayed_start')) })
      return { ok: true }
    }
    if (t.agentRun && !t.agentRun.call) return { ok: false, error: tr('server.runner.the_task_is_already_in') }
    if (!Number.isFinite(at) || at <= Date.now()) return { ok: false, error: tr('server.runner.that_time_has_already_passed') }
    if (at > Date.now() + LATER_MAX) return { ok: false, error: tr('server.runner.a_start_can_be_delayed') }
    // on «На мне» the start first takes it back to the step it came from
    if (!startStep(flow.nodes, flow.edges, t.back?.step ?? t.stepId, n => ENGINES.has(this.agentFor(flow, n, t)?.engine ?? ''))) return { ok: false, error: tr('server.runner.there_is_no_further_step') }
    this.patchTask(id, { startAt: { at, by: who.by, tz, chain }, ...log(rec('events.runner.the_start_to', { startAt: !!(t.startAt), at: dateWords(at, tz) })) })
    return { ok: true }
  }
  /** Those whose time has come go the way «Запустить» goes: with no runtime or limit they wait in the queue, which says why. */
  private startDue() {
    const now = Date.now()
    for (const [id, at] of this.later) if (at <= now) try {
      const t = this.store.get('tasks', id) as Task | undefined, s = t?.startAt
      if (!s) { this.later.delete(id); continue }
      if (t.agentRun?.call) continue   // an agent answers in its thread: right after that
      const r = this.startTask(id, s.chain, this.bootAt > s.at ? rec('events.runner.started_late_the_server_was', { sAt: dateWords(s.at, s.tz) }) : rec('events.runner.started_at_the_set_time'))
      if (!r.ok) this.patchTask(id, { startAt: undefined }, rec('events.runner.not_started_at_the_set', { error: cause(r.error) }))
    } catch (e) { this.later.delete(id); this.log(`task ${id} not started at its time: ${(e as Error)?.stack ?? e}`) }
  }

  /** «Стоп»: the agent's run ends where it is and the task stays on its step, until «Запустить» or a move. */
  stopTask(id: string): { ok: boolean; error?: string } {
    const t = this.store.get('tasks', id) as Task | undefined
    if (!t?.agentRun) return { ok: false, error: tr('server.runner.nobody_is_working_on_the') }
    const act = this.active.get(id), back = t.agentRun.call?.back
    if (act) this.byHand.add(act.runId)
    this.cancel(id, 'stopped by a person')
    this.waitNote.delete(id)
    // an answer in the thread stopped: the task is back where it was before the call
    this.patchTask(id, { agentRun: undefined, calls: undefined, ...(back && !back.agentRun ? { state: back.state } : { state: 'stopped' }) }, rec('events.runner.stopped_by_hand'))
    return { ok: true }
  }

  /** «Отправить сейчас» under a message the step's run has not read: the run ends where it is and its session goes on at once with it. */
  nowTask(id: string): { ok: boolean; error?: string } {
    const t = this.store.get('tasks', id) as Task | undefined, act = this.active.get(id)
    if (!t?.agentRun || t.agentRun.call || !act) return { ok: false, error: tr('server.runner.the_steps_agent_is_not') }
    this.byHand.add(act.runId)
    this.cancel(id, 'a message sent now')
    this.waitNote.delete(id)
    // owed from now on, so nobody takes its place; it starts once the run has written its end, in its session, and finds what it has not read
    this.safely(id, { why: rec('events.runner.a_new_message_in_the'), resume: true, first: true })
    return { ok: true }
  }

  /**
   * A card put in its turn by hand: before or after another waiting one, with neither the next to start. One that
   * nobody was to work is started first. Nobody at work is stopped: with no free place it waits for the next one.
   */
  turnTask(id: string, at: { before?: string; after?: string } = {}): { ok: boolean; error?: string } {
    const get = () => this.store.get('tasks', id) as Task | undefined
    if (get()?.agentRun?.status === 'running') return { ok: false, error: tr('server.runner.the_task_is_already_in') }
    if (!get()?.agentRun) { const r = this.startTask(id); if (!r.ok) return r }
    if (get()?.agentRun?.status !== 'queued') return { ok: true }   // started at once
    const orgId = this.store.orgOf('tasks', id), list = this.inLine().filter(t => t.id !== id && this.store.orgOf('tasks', t.id) === orgId)
    // the neighbour may have started meanwhile: then the place by it is the first one
    const to = at.before ? Math.max(0, list.findIndex(t => t.id === at.before)) : at.after ? list.findIndex(t => t.id === at.after) + 1 : 0
    list.splice(to, 0, get()!)
    // everyone up to it keeps the turn the person saw; those behind go on by the rule
    const last = Math.max(to, list.findLastIndex(t => t.agentRun?.turn !== undefined))
    list.slice(0, last + 1).forEach((t, turn) => { if (t.agentRun!.turn !== turn) this.store.patch('tasks', t.id, { agentRun: { ...t.agentRun!, turn } }, 'runner') })
    this.pump()
    return { ok: true }
  }

  /** What would keep the task from starting now, told while its card is carried; nothing when it would start. */
  waitOf(id: string): Omit<RunWait, 'at'> | undefined {
    const t = this.store.get('tasks', id) as Task | undefined, { note, waitInfo } = t ? this.placeFor(t).why ?? {} : {}
    return waitInfo && { ...waitInfo, note: note! }
  }

  /** An agent is asked about a message that is already in the thread: again after a failure, or one that named nobody. */
  askAbout(taskId: string, comment: string, agent: string): { ok: boolean; error?: string } {
    const t = this.store.get('tasks', taskId) as Task | undefined
    if (!t?.comments?.some(c => c.id === comment)) return { ok: false, error: tr('server.runner.there_is_no_such_message') }
    const a = this.agentNamed(String(this.store.get('projects', t.projectId)?.orgId ?? ''), agent)
    if (!a || !ENGINES.has(a.engine ?? '')) return { ok: false, error: tr('server.runner.the_agent_cannot_answer', { agent }) }
    const c = t.agentRun?.call
    if (c?.agent !== agent || c.comment !== comment) this.addCalls(taskId, [{ agent, comment }])
    return { ok: true }
  }

  /** Called agents join the task's list; the one about to work this step anyway reads the thread when it starts. */
  private addCalls(taskId: string, calls: Call[]) {
    const t = this.store.get('tasks', taskId) as Task | undefined
    if (!t) return
    const flow = this.store.get('flows', t.flowId) as Flow | undefined
    const node = flow?.nodes.find(n => n.id === t.stepId)
    const stepAgent = flow && node && t.agentRun?.status === 'queued' && !t.agentRun.call ? this.agentFor(flow, node, t)?.name : undefined
    const add = calls.filter(c => c.agent !== stepAgent && !(t.calls ?? []).some(x => x.agent === c.agent && x.comment === c.comment))
    const busy = !!t.agentRun && (t.agentRun.status === 'running' || !!t.agentRun.call)
    const note = [
      ...calls.filter(c => c.agent === stepAgent).map(c => rec('events.runner.will_read_the_message_when', { agent: c.agent })),
      ...add.map(c => busy ? rec('events.runner.will_answer_in_the_thread', { agent: c.agent }) : rec('events.runner.was_called_to_the_thread', { agent: c.agent })),
    ].join('; ')
    this.patchTask(t.id, add.length ? { calls: [...(t.calls ?? []), ...add] } : {}, note || undefined)
    this.nextCall(t.id)
  }

  /** The first called agent runs when the task has no run going; a step run that was queued waits until it has answered. */
  private nextCall(taskId: string) {
    if (this.stopped) return   // the store may be closed already
    const t = this.store.get('tasks', taskId) as Task | undefined
    if (!t?.calls?.length || this.active.has(t.id) || this.starting.has(t.id) || this.ending.has(t.id)) return
    if (t.agentRun?.status === 'running' || t.agentRun?.call) return
    const [call, ...rest] = t.calls
    this.queue = this.queue.filter(x => x !== t.id)
    this.patchTask(t.id, { calls: rest.length ? rest : undefined, state: 'queued',
      agentRun: { step: t.stepId, status: 'queued', turn: t.agentRun?.turn, why: rec('events.runner.were_called_to_the_thread', { agent: call.agent }), call: { ...call, back: { state: t.state, agentRun: t.agentRun && { ...t.agentRun, wait: undefined } } } } })
    this.enqueue(t.id)
    this.pump()
  }

  /** A call answered or failed: the task goes back to what it was doing; a step run it held up goes on. */
  private endCall(t: Task, extra: Record<string, unknown>, logText: string, by: string) {
    const back = t.agentRun!.call!.back, now = this.store.get('tasks', t.id) as Task
    // the answer to a question that stands may come while an agent talks in the thread: it is still the answer, not more talk
    const waiter = back.state === 'waiting' && !back.agentRun ? this.waitingRun(now) : undefined
    const took = new Set(waiter?.entries.flatMap(e => e.took ?? [])), since = Number(waiter?.askedAt ?? waiter?.endedAt)
    const answered = !!waiter && !!now.comments?.some(c => {
      if (!isPerson(c.by) || c.at <= since || took.has(c.id)) return false
      const called = this.calledIn(now, [c])
      return !called.length || called.some(x => x.agent === waiter.agent)
    })
    const calls = answered ? now.calls?.filter(c => c.agent !== waiter!.agent) : now.calls
    this.patchTask(t.id, { ...extra, calls: calls?.length ? calls : undefined, agentRun: back.agentRun ? { ...back.agentRun, status: 'queued', runId: undefined, pid: undefined } : undefined, state: back.state }, logText, by)
    if (back.agentRun) this.enqueue(t.id)
    if (answered) queueMicrotask(() => { this.goBack(t.id); this.safely(t.id, { answered: true, why: rec('events.runner.an_answer_came_in_the') }) })
  }

  /** The waiting tasks, the next to start first. */
  private inLine(): Task[] {
    const ahead = new Map<string, Map<string, number>>()
    const left = (t: Task) => {
      if (!ahead.has(t.flowId)) ahead.set(t.flowId, stepsAhead(this.store.get('flows', t.flowId) as Flow | undefined))
      return ahead.get(t.flowId)!.get(t.stepId) ?? 0
    }
    return inTurn(this.queue.flatMap(id => (this.store.get('tasks', id) as Task | undefined) ?? []), left, id => this.store.get('flows', id) as Flow | undefined)
  }

  /** The account a task would run on, and why it cannot start on it now. */
  private placeFor(t: Task) {
    const pick = this.pickAccount(t), full = pick.waitInfo?.kind === 'account' ? undefined : this.fullCycle(t) ?? (pick.wait || pick.runtime ? undefined : this.fullServer())
    return { pick, why: full ?? (pick.wait ? pick : undefined) }
  }

  /** Who may start now starts, in turn; everyone else is told what holds them. */
  pump() {
    if (this.stopped) return
    const queue = this.inLine()
    const later: string[] = [], waiting = new Map<string, number>()
    this.queue = []
    for (const t of queue) {
      const id = t.id
      if (this.ending.has(id) || this.starting.has(id)) { later.push(id); continue }   // its stopped run has not exited yet
      if (!t.agentRun || t.agentRun.status !== 'queued' || t.agentRun.step !== t.stepId) continue
      let place: ReturnType<Runner['placeFor']>
      // one malformed cycle or pool fails its own task; the others in the queue still start
      try { place = this.placeFor(t) } catch (e) { this.log(`place ${id} failed: ${(e as Error)?.stack ?? e}`); this.failStart(t, e); continue }
      const { pick, why } = place
      if (why) {
        later.push(id)
        const { note, waitInfo } = why
        if (waitInfo?.kind === 'slots') {
          const key = waitInfo.reason === 'cycle' ? t.flowId : waitInfo.poolId ?? waitInfo.subId ?? waitInfo.runtimeId ?? `server ${this.store.orgOf('tasks', id)}`
          waiting.set(key, (waiting.get(key) ?? 0) + 1)
          this.noteTurn(t, { ...waitInfo, note: note!, place: waiting.get(key) })
        } else if (note) this.noteWaiting(t, t.agentRun.call ? rec('events.runner.cannot_answer_now', { agent: t.agentRun.call.agent, note }) : note, waitInfo)
        continue
      }
      this.waitNote.delete(id)
      const mine = { flowId: t.flowId, poolId: pick.poolId, subId: pick.sub?.id, runtimeId: pick.runtime?.id }
      this.starting.add(id); this.assigned.set(id, mine)
      this.held(t, mine, this.inSpeech(t, () => this.run(t, pick)))
    }
    this.queue.unshift(...later)
  }
  /** The language an agent is told its task in and answers in: the task's own; by its letters alone English and what its person reads are not told apart. */
  private speech(t: Task): string {
    const person = personFor(t, undefined, this.people(String(this.store.orgOf('tasks', t.id))))
    return textLanguage(`${t.title}\n${t.description ?? ''}`, this.opts.langOf?.(person) ?? locale())
  }
  /** Does it in the language of the task: what is started from here is, whoever asked. */
  private inSpeech<T>(t: Task | undefined, fn: () => T): T { return t ? inLang(this.speech(t), fn) : fn() }
  /** A run keeps its place until the last write about it. */
  private held(t: Task, mine: Held, run: Promise<void>) {
    const id = t.id
    run.catch(e => {
      this.log(`run ${id} crashed: ${e?.stack ?? e}`)
      if (this.stopped) return
      if (this.assigned.get(id) === mine) this.active.delete(id)
      this.failStart(t, e)
    })
      // the task's next step may have started already, with a place of its own; a cancelled run holds its place until `cancel` lets it go
      .finally(() => { if (this.assigned.get(id) === mine && !this.ending.has(id)) { this.starting.delete(id); this.assigned.delete(id) } this.nextCall(id); this.pump() })
  }

  /** `t` as it was when its run was to start: moved, stopped or asked another thing since, it is not that run's to fail. */
  private failStart(t: Task, e: unknown) {
    const now = this.store.get('tasks', t.id) as Task | undefined, r = now?.agentRun, why = rec('events.runner.start_failed', { String: cause((e as Error)?.message ?? e) })
    if (!now || !r || now.stepId !== t.stepId || r.call?.comment !== t.agentRun?.call?.comment || r.call?.agent !== t.agentRun?.call?.agent) return
    // a question in the thread is not the step's work: what it held up goes on
    if (r.call) this.endCall(now, {}, rec('events.runner.could_not_answer', { agent: r.call.agent, why }), 'runner')
    else this.failTask(now, why)
  }

  /** The runs going now that hold a place of this kind. */
  private busy(is: (a: Held) => boolean): number {
    return [...this.assigned].filter(([id, a]) => (this.active.has(id) || this.starting.has(id) || this.ending.has(id)) && is(a)).length
  }
  private full(busy: number, of: number, note: string, info: Partial<RunWait>) {
    return busy < of ? undefined : { wait: true, note: rec('events.runner.of_the_task_waits_its', { note, busy, of }), waitInfo: { kind: 'slots' as const, busy, of, ...info } }
  }
  private fullCycle(t: Task) {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined
    const { parallel } = takes(flow)
    return flow && parallel ? this.full(this.busy(a => a.flowId === flow.id), parallel, rec('events.runner.the_cycle_is_running_as', { flowName: flow.name }), { reason: 'cycle' }) : undefined
  }
  usingHere(engine: string) {
    return [...this.active.values()].some(a => {
      const run = this.store.get('runs', a.runId)
      return !run?.runtimeId && run?.engine === engine
    })
  }
  /** How many agents work on this computer at once: the number set in «Рантаймы», else what its memory gives. 0 (a server that runs nobody's agent) stays 0. */
  get hereSlots(): number {
    const row = this.opts.maxRuns ? this.store.db.prepare(`SELECT v FROM meta WHERE k = 'here_slots'`).get() as { v: string } | undefined : undefined
    return row ? Number(row.v) : this.opts.maxRuns
  }
  setHereSlots(n: number) {
    // back at the memory's number it follows the memory again
    if (n === this.opts.maxRuns) this.store.db.prepare(`DELETE FROM meta WHERE k = 'here_slots'`).run()
    else this.store.db.prepare(`INSERT INTO meta (k, v) VALUES ('here_slots', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`).run(String(n))
    this.pump()
  }
  private fullServer() { return this.full(this.active.size + this.starting.size + this.ending.size - this.busy(a => !!a.runtimeId), this.hereSlots, rec('events.runner.the_server_is_busy'), { reason: 'server' }) }

  /** A wait for a free place only shows on the card: no history, and the task does not count as changed. */
  private noteTurn(t: Task, wait: Omit<RunWait, 'at'>) {
    const was = t.agentRun!.wait
    if (was && (['note', 'reason', 'place'] as const).every(k => was[k] === wait[k])) return
    this.waitNote.delete(t.id)
    this.store.patch('tasks', t.id, { agentRun: { ...t.agentRun!, wait: { ...wait, at: Date.now() } }, state: 'queued' }, 'runner')
  }

  private noteWaiting(t: Task, note: string, info?: Omit<RunWait, 'note' | 'at'>) {
    if (this.waitNote.get(t.id) === note && t.agentRun?.wait) return
    this.waitNote.set(t.id, note)
    this.log(`wait ${t.id}: ${note}`)
    this.patchTask(t.id, t.agentRun ? { agentRun: { ...t.agentRun, wait: { kind: 'account', ...info, note, at: Date.now() } }, state: 'queued' } : {}, note)
  }

  /** Where an agent works this task: as chosen on the task, else on the agent, else the organization's default if its engine can work there; 'server' is this computer. */
  private whereOf(t: Task, agent: Agent): string {
    return t.runtime || this.opts.runtimes.whereOf(agent)
  }
  /** Who a run of this task is owed to: the one called in its thread, else the agent of its step. */
  private agentOn(t: Task): Agent | undefined {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined, node = flow?.nodes.find(n => n.id === t.stepId), orgId = this.store.get('projects', t.projectId)?.orgId
    return !orgId ? undefined : t.agentRun?.call ? this.agentNamed(String(orgId), t.agentRun.call.agent) : flow && node && this.agentFor(flow, node, t)
  }

  /** The pool or subscription an agent is on. What it names was deleted: the one it goes on with (`nextAccount`). */
  private accountOf(agent: Agent, orgId: string): string | undefined {
    const ref = agent.subscriptionId
    if (!ref || this.store.get('subscriptions', ref) || this.store.get('pools', ref)) return ref
    return nextAccount(agent, this.store.list('subscriptions', [orgId]) as Sub[], s => this.ready(s))?.id
  }

  /**
   * Which account a run uses. The agent's subscriptionId names a pool or a subscription (the
   * setting is what runs). A pool: among its members of the engine's provider that are not exhausted, the one with most of
   * the 5-hour limit left ('most-left', unknown counts as 100) or the first ('in-order'); at most `slots` runs at once. A
   * subscription: that one alone, a pool it belongs to included, with `slots` of its own; when it is spent the task waits for it.
   */
  private pickAccount(t: Task): { wait: boolean; note?: string; waitInfo?: Omit<RunWait, 'note' | 'at'>; sub?: Sub; poolId?: string; env?: Record<string, string>; runtime?: Runtime } {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined
    const node = flow?.nodes.find(n => n.id === t.stepId)
    const project = this.store.get('projects', t.projectId) as (Doc & { orgId: string }) | undefined
    const agent = this.agentOn(t)
    if (!agent || !project) return { wait: false }
    const orgId = project.orgId, where = this.whereOf(t, agent), ref = this.accountOf(agent, orgId)
    // the org's own cloud works under the org's subscriptions, so the account is picked for it as for this computer
    const at = where !== 'server' ? this.pickRuntime(agent, where) : undefined, home = !at && serverLogin()
    if (at && !at.runtime?.cloud) return at
    // a server for people from outside runs nobody's agent on itself: only on the person's own runtime (deploy/user-box.sh)
    if (!at && !this.opts.maxRuns) return { wait: true, note: rec('events.runner.agents_here_work_only_in'), waitInfo: { kind: 'account', reason: 'noserver', agent: agent.name } }
    if (!at && pageLogin() && agent.engine === 'antigravity' && !onGoogle(this.store.list('subscriptions', [orgId]) as Sub[], this.store.list('pools', [orgId]) as Pool[], ref)) {   // no Google subscription: this computer's sign-in of the org
      const ready = this.opts.runtimes.hasAgy(orgId)
      if (ready === undefined) void this.opts.runtimes.here(orgId).then(() => this.pump())
      return ready ? { wait: false } : { wait: true, note: rec('events.runner.sign_in_to_antigravity_on'), waitInfo: { kind: 'account', reason: 'nologin', agent: agent.name, runtime: tr('shared.runner.this_computer') } }
    }
    const provider = providerOf(agent.engine ?? 'claude-code')
    const subs = this.store.list('subscriptions', [orgId]) as Sub[]
    if (!subs.length && !home) return { wait: true, note: rec('events.runner.the_organization_has_no_subscriptions'), waitInfo: { kind: 'account', reason: 'none', agent: agent.name } }
    const pools = this.store.list('pools', [orgId]) as Pool[]
    const own = ref ? subs.find(s => s.id === ref) : undefined
    const pool = ref ? pools.find(p => p.id === ref) : undefined
    if (!pool && !own) return home ? { wait: false } : { wait: true, note: rec('events.runner.the_agent_has_no_subscription', { agentName: agent.name }), waitInfo: { kind: 'account', reason: 'unset', agent: agent.name } }
    const now = Date.now()
    let chosen: Sub | undefined
    if (pool) {
      const full = this.full(this.busy(a => a.poolId === pool.id), slotsOf(pool), rec('events.runner.all_slots_of_the_pool', { poolName: pool.name }), { reason: 'slots', agent: agent.name, poolId: pool.id })
      if (full) return full
      const members = pool.members.map(id => subs.find(s => s.id === id)).filter((s): s is Sub => !!s && s.provider === provider)
      // After a refusal, let only one run try this account until it answers.
      const free = members.filter(s => this.hasCredentials(s, orgId) && !exhausted(s, now)
        && (!s.refusal || (s.refusal.retryAt <= now && !this.busy(a => a.subId === s.id))))
      // one that refused lately rests while another can work; with no other it is tried every five minutes
      const rested = free.filter(s => !s.refusal || restsUntil(s.refusal) <= now), usable = rested.length ? rested : free
      // a stopped run's or the task's session lives in its account
      const keep = t.agentRun?.call ? this.runsOf(t.id, orgId).find(r => r.agent === agent.name && r.sessionId && r.engine === agent.engine)?.subscriptionId : flow && node ? (this.stoppedRun(t, agent, orgId) ?? (node.data.fresh ? undefined : this.taskSession(t, agent, orgId)))?.subscriptionId : undefined
      chosen = usable.find(s => s.id === keep) ?? (pool.strategy === 'in-order' ? usable[0] : usable.reduce<Sub | undefined>((best, s) => !best || leftOf(s, now) > leftOf(best, now) ? s : best, undefined))
      if (!chosen) {
        const rejected = members.find(s => s.refusal)
        if (rejected?.refusal) return { wait: true, note: rec('events.runner.the_pool_waits_for_an', { poolName: pool.name, rejectedName: rejected.name, reason: rejected.refusal.reason }), waitInfo: { kind: 'account', agent: agent.name, poolId: pool.id, subIds: members.map(m => m.id) } }
        return { wait: true, note: members.length ? members.every(s => !hasLogin(s)) ? rec('events.runner.no_account_in_the_pool', { poolName: pool.name, membersName: members[0].name }) : rec('events.runner.no_available_account_in_the', { poolName: pool.name }) : rec('events.runner.the_pool_has_no_accounts', { poolName: pool.name, engine: agent.engine }),
          waitInfo: { kind: 'account', agent: agent.name, poolId: pool.id, subIds: members.map(m => m.id), ...this.missing(members, orgId, now) } }
      }
    } else if (own && own.provider === provider) {
      if (!this.hasCredentials(own, orgId)) return { wait: true, note: hasLogin(own) ? rec('events.runner.no_available_account_the_subscription', { ownName: own.name }) : rec('events.runner.the_subscription_is_not_signed', { ownName: own.name }), waitInfo: { kind: 'account', agent: agent.name, subIds: [own.id], ...this.missing([own], orgId, now) } }
      if (exhausted(own, now)) return { wait: true, note: rec('events.runner.the_subscription_has_used_up', { ownName: own.name }), waitInfo: { kind: 'account', agent: agent.name, subIds: [own.id], ...this.missing([own], orgId, now) } }
      const full = this.full(this.busy(a => !a.poolId && a.subId === own.id), slotsOf(own), rec('events.runner.all_slots_of_the_subscription', { ownName: own.name }), { reason: 'sub', agent: agent.name, subId: own.id })
      if (full) return full
      chosen = own
    } else return home ? { wait: false } : { wait: true, note: rec('events.runner.the_subscription_does_not_suit', { ownName: own!.name, engine: agent.engine ?? 'claude-code' }), waitInfo: { kind: 'account', reason: 'engine', agent: agent.name, subIds: [own!.id] } }
    return { wait: false, sub: chosen, poolId: pool?.id, runtime: at?.runtime }
  }

  /** An agent on another machine works under that machine's own sign-in: no subscription of this server is asked or sent. The cloud has none (`Usage.lend`). */
  private pickRuntime(agent: Agent, id: string): { wait: boolean; note?: string; waitInfo?: Omit<RunWait, 'note' | 'at'>; runtime?: Runtime } {
    const r = this.opts.runtimes.get(id, agent.orgId), engine = agent.engine === 'antigravity' ? 'Antigravity' : agent.engine === 'codex' ? 'Codex' : 'Claude Code'
    const not = (reason: RunWait['reason'], note: string) => ({ wait: true, note: rec('events.runner.the_task_waits', { note }), waitInfo: { kind: 'account' as const, reason, agent: agent.name, runtimeId: id, runtime: r?.name } })
    if (!r) return not('gone', rec('events.runner.the_runtime_of_the_agent', { agentName: agent.name }))
    const lack = this.opts.runtimes.lackOf(r, agent.engine ?? 'claude-code')
    if (lack) return not(lack, { gone: '', cloud: rec('events.runner.the_cloud_is_getting_ready'), paused: rec('events.runner.the_runtime_is_paused', { rName: r.name }), offline: rec('events.runner.the_runtime_is_offline', { rName: r.name }), nogit: rec('events.runner.the_runtime_has_no_git', { rName: r.name }),
      noengine: rec('events.runner.the_runtime_has_no', { rName: r.name, engine }), nologin: rec('events.runner.is_not_signed_in_on', { rName: r.name, engine }) }[lack])
    const mine = r.cloud ? undefined : r.limits?.[agent.engine ?? 'claude-code'], until = mine && spentUntil(mine, Date.now(), FLOOR)
    if (until) { const w = not('limit', rec('events.runner.the_limit_is_used_up', { rName: r.name, engine })); return { ...w, waitInfo: { ...w.waitInfo, until } } }
    return this.full(this.busy(a => a.runtimeId === id), slotsOf(r), rec('events.runner.all_slots_of_the_runtime', { rName: r.name }), { reason: 'runtime', agent: agent.name, runtimeId: id, runtime: r.name }) ?? { wait: false, runtime: r }
  }

  /** What keeps these subscriptions from taking a run: a spent limit that refills by itself comes first, then a missing sign-in or key. */
  private missing(subs: Sub[], orgId: string, now: number): Pick<RunWait, 'reason' | 'subId' | 'until'> {
    const spent = subs.filter(s => this.hasCredentials(s, orgId) && exhausted(s, now)).map(s => ({ s, until: spentUntil(s, now, FLOOR) ?? 0 })).sort((a, b) => a.until - b.until)
    if (spent.length) return { reason: 'limit', subId: spent[0].s.id, until: spent[0].until }
    const out = subs.find(s => s.kind !== 'api') ?? subs[0]
    return out ? { reason: out.kind === 'api' ? 'key' : 'login', subId: out.id } : { reason: 'engine' }
  }

  /** Signed in, or its key is in «Секреты», as the page's `ready` (src/limits.tsx). */
  ready(sub: Sub): boolean { return this.hasCredentials(sub, sub.orgId) && !(sub.kind === 'plan' && ['attention', 'expired'].includes(sub.status ?? '')) }
  private hasCredentials(sub: Sub, orgId: string): boolean {
    if (sub.orgId !== orgId) return false
    if (sub.kind !== 'api') return hasLogin(sub)
    const s = this.secrets.named(orgId, sub.secretName)
    return !!s && this.secrets.has(s.id, orgId)
  }

  /** The environment that makes the engine use this account; never logged. */
  private accountEnv(sub: Sub, orgId: string): Record<string, string> {
    if (sub.kind === 'api') {
      const v = this.secrets.valueOf(orgId, sub.secretName)
      return v ? keyEnv(sub.provider, v) : {}
    }
    return loginEnv(sub)
  }

  /** Whose limits an engine tells of: the subscription's, or on a person's own machine those of its sign-in there. */
  private limitsTo(account: Sub | undefined, runtimeId: string | undefined, engine: string): ((l: Limits) => void) | undefined {
    if (account) return account.kind === 'plan' ? l => this.recordLimits(account.id, l) : undefined
    return runtimeId ? l => {
      const r = this.store.get('runtimes', runtimeId) as Runtime | undefined
      if (r) this.store.patch('runtimes', runtimeId, { limits: { ...r.limits, [engine]: { ...r.limits?.[engine], ...l } } }, 'server')
    } : undefined
  }
  /** The engine reported the account's limits: they go onto the subscription, with when they were measured. */
  private recordLimits(subId: string, l: Limits) {
    const cur = this.store.get('subscriptions', subId) as Sub | undefined
    if (!cur || cur.kind !== 'plan') return
    const ch: Record<string, unknown> = { usageAt: Date.now() }
    let changed = false
    for (const k of ['limit5h', 'reset5hAt', 'limitWeek', 'resetWeekAt'] as const) if (l[k] !== undefined) { ch[k] = l[k]; if (cur[k] !== l[k]) changed = true }
    if (changed || !cur.usageAt || Date.now() - cur.usageAt > 60_000) this.store.patch('subscriptions', subId, ch, 'server')
  }

  private agentNamed(orgId: string, name: string): Agent | undefined {
    return (this.store.list('agents', [orgId]) as Agent[]).find(a => a.name === name)
  }

  /** Who works a step of this task (`workerOf`); a chosen agent that is gone leaves it to the step's own. */
  private agentFor(flow: Flow, node: Node, t: Task): Agent | undefined {
    const orgId = String(this.store.get('projects', flow.projectId)?.orgId ?? '')
    return this.agentNamed(orgId, workerOf(node.data, t) ?? '') ?? this.agentNamed(orgId, node.data.agent ?? '')
  }

  /** How hard an agent thinks on a step of this task: as chosen for the task, else as the agent is set. */
  private levelFor(agent: Agent | undefined, t: Task): Level | undefined {
    const own = agent && !t.returnTo && pickOf(t)?.agent === agent.name ? pickOf(t)?.level : undefined
    return agent && levelOf(agent.model, own ?? agent.thinking)
  }

  /** What `agents_list` tells an agent at work: everyone who can be given its task, as they are right now, and how to give it. Facts only, a skill says how to choose. */
  roster(taskId: string): string {
    const t = this.store.get('tasks', taskId) as Task, orgId = this.store.orgOf('tasks', taskId)!
    const subs = this.store.list('subscriptions', [orgId]) as Sub[], pools = this.store.list('pools', [orgId]) as Pool[], now = Date.now()
    const load = new Map<string, { runs: number; waits: number }>()
    for (const x of this.store.list('tasks', [orgId]) as Task[]) {
      if (!x.agentRun || x.id === t.id) continue
      const flow = this.store.get('flows', x.flowId) as Flow | undefined, node = this.nodeOf(x), name = x.agentRun.call?.agent ?? (flow && node && this.agentFor(flow, node, x)?.name)
      if (!name) continue
      const l = load.get(name) ?? { runs: 0, waits: 0 }
      l[x.agentRun.status === 'running' ? 'runs' : 'waits']++
      load.set(name, l)
    }
    const left = (v: number | undefined, reset: number | undefined) => v === undefined ? tr('prompts.runner.not_measured') : reset && reset <= now ? '100%' : `${Math.round(v)}%`
    const agents = (this.store.list('agents', [orgId]) as Agent[]).filter(a => ENGINES.has(a.engine ?? '')).map(a => {
      const levels = levelsOf(a.model), [input, output] = priceOf(a.model), l = load.get(a.name)
      const mine = !this.opts.runtimes.onSubs(this.whereOf(t, a), orgId) ? [] : (pools.find(p => p.id === a.subscriptionId)?.members ?? [this.accountOf(a, orgId)]).flatMap(id => subs.find(s => s.id === id && s.provider === providerOf(a.engine!)) ?? [])
      // the same question the queue asks: could this agent start now
      const held = this.pickAccount({ ...t, agentRun: { step: t.stepId, status: 'queued', call: { agent: a.name, comment: '', back: { state: t.state } } } })
      return `- ${[`${a.name}: ${String(a.role ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || tr('shared.cycle_draft.no_description')}`,
        tr('prompts.runner.model_and_per_million_input', { model: a.model, input, output }),
        levels.length ? tr('prompts.runner.levels_usually', { levels: levels.join(', '), model: levelOf(a.model, a.thinking) }) : tr('prompts.runner.no_levels'),
        ...(a.skills?.length ? [tr('prompts.runner.skills', { skills: a.skills.join(', ') })] : []), ...(a.permissions === 'read-only' ? [tr('prompts.runner.read_only')] : []),
        l ? tr('prompts.runner.tasks_running_waiting', { runs: l.runs, waits: l.waits }) : tr('prompts.runner.free'),
        ...mine.filter(s => s.kind === 'plan').map(s => tr('prompts.runner.limit_left_for_5_hours', { sName: s.name, limit5h: left(s.limit5h, s.reset5hAt), limitWeek: left(s.limitWeek, s.resetWeekAt) })),
        ...(held.wait ? [tr('prompts.runner.will_not_start_now', { note: shown(held.note)?.replace(TASK_WAITS, '') })] : [])].join('; ')}`
    }).join('\n')
    // one called into the thread answers a message, the task is not its to give
    return tr('prompts.runner.agents_now', { agents, call: t.agentRun?.call ? '' : `\n\n${givePart(chosenByPerson(t) ? { agent: leadOf(t)!, person: true } : pickOf(t))}` })
  }

  /** The executor an agent named in its answer, ready for the task; `no`: why its answer cannot be taken. */
  private chosen(t: Task, orgId: string, by: string, said: Named): { set: Partial<Task>; log: string } | { no: string; set?: undefined; clear?: Partial<Task> } {
    if (chosenByPerson(t)) return { no: rec('events.runner.a_person_has_already_chosen', { t: leadOf(t) }) }
    const a = (this.store.list('agents', [orgId]) as Agent[]).find(x => x.name.toLowerCase() === said.agent.toLowerCase() && ENGINES.has(x.engine ?? ''))
    // an earlier choice does not stand in for the one that failed: the step's own agent works
    if (!a) return { no: rec('events.runner.there_is_no_agent', { agent: said.agent }), clear: { assignee: undefined, lead: undefined, pick: undefined } }
    const level = levelOf(a.model, said.level ?? a.thinking), why = said.why
    return { set: { assignee: a.name, lead: undefined, pick: { agent: a.name, level, hint: said.hint, why, by, at: Date.now() } }, log: rec('events.runner.chose_the_assignee', { aName: a.name, level: !!(level), level2: (level) ? levelName(level) : '', because: !!why, why }) }
  }

  /** The task's runs, the latest first. */
  private runsOf(taskId: string, orgId: string): RunDoc[] {
    return (this.store.find('runs', 'taskId', taskId, orgId) as RunDoc[]).sort((a, b) => Number(b.startedAt) - Number(a.startedAt))
  }

  /**
   * The session an agent continues on this task, whoever worked the steps between: its latest
   * run here that ended well (a discussion reply or a step done, returned, or waiting for an answer) on the same engine. A failed run is passed
   * over, so a crash never makes the next step resume a broken session; with none the step starts fresh. A run with
   * «Новая сессия» (the step's `fresh`) is a session of its own and is passed over too.
   */
  private taskSession(t: Task, agent: Agent, orgId: string): RunDoc | undefined {
    return this.runsOf(t.id, orgId).find(r => r.agent === agent.name && r.engine === agent.engine && !!r.sessionId && !r.fresh && (r.status === 'ok' || r.status === 'returned'))
  }

  /** Whether a session was last told the title and description the task has now. A prompt the engine never answered does not count. */
  private knowsText(t: Task, prior: RunDoc, orgId: string): boolean {
    const runs = this.runsOf(t.id, orgId).filter(r => r.id === prior.id || r.sessionId && r.sessionId === prior.sessionId)
    const turns = (r: RunDoc) => r.turns as Array<{ entry?: number; input?: Block[]; output?: unknown[] }>
    const last = runs.flatMap(r => r.entries.filter((e, i) => e.told && turns(r).some(x => x.entry === i && x.output?.length))).sort((a, b) => b.at - a.at)[0]
    if (last) return last.told === toldOf(t)
    // a session from before `told` was kept: its first message has the text it knows
    const text = `${t.title}\n\n${t.description?.trim() || tr('prompts.runner.no_description_is_given')}`
    return runs.some(r => turns(r).some(x => x.input?.some(b => b.kind === 'user' && b.body.includes(text))))
  }

  /** What a session of this task had counted when its last call ended, whichever run that was. */
  private sessionTotal(taskId: string, orgId: string, sessionId: string): SessionTotal | undefined {
    return this.runsOf(taskId, orgId).filter(r => (r.sessionId ?? r.resumes) === sessionId && r.total).sort((a, b) => Number(b.endedAt ?? 0) - Number(a.endedAt ?? 0))[0]?.total
  }

  /** The session's runs, and its last request the model counted. */
  private restOf(r: RunDoc) {
    const runs = this.runsOf(r.taskId, String(r.orgId)).filter(x => x.sessionId === r.sessionId)
    const last = runs.flatMap(x => x.turns as Turn[]).filter(x => x.inTok).sort((a, b) => a.at - b.at).at(-1)
    return { runs, last, size: last ? last.compacted ?? last.inTok + last.outTok : 0 }
  }

  /** A run has ended: its session, if it is large, is compacted once after some quiet, while its cache is warm. */
  private rest(docId: string, notBefore = 0) {
    const r = this.store.get('runs', docId) as RunDoc | undefined, id = r?.sessionId, quiet = quietMs()
    if (this.stopped || !r || !id || !quiet || r.engine !== 'claude-code' || r.status !== 'ok' && r.status !== 'returned' || this.compacting.has(id)) return
    clearTimeout(this.quiet.get(id)); this.quiet.delete(id)
    const { last, size } = this.restOf(r), now = Date.now()
    if (!last || last.compacted || size <= largeTokens() || last.at + WARM_MS <= now) return
    const timer = setTimeout(() => { this.quiet.delete(id); void this.warm(docId).catch(e => this.log(`compaction of ${docId}: ${(e as Error)?.stack ?? e}`)) }, Math.max(notBefore, last.at + quiet - now))
    timer.unref()
    this.quiet.set(id, timer)
  }

  /** Whether the agent of this run may still be given the task: it is not over, and a step of its cycle is the agent's. */
  private mayReturn(t: Task, r: RunDoc): boolean {
    const flow = this.store.get('flows', t.flowId) as Flow | undefined
    if (!flow || !Array.isArray(flow.nodes) || t.stepId === 'done' || t.state === 'done' || this.nodeOf(t)?.data.kind === 'end' || isLook(flow, t.stepId)) return false
    return !!r.waiting || !r.fresh && flow.nodes.some(n => n.data?.kind === 'step' && !n.data.disabled && !n.data.fresh && this.agentFor(flow, n, t)?.name === r.agent)
  }

  /** The cloud works by a token lent to it, and getting one may take a moment: everything else is looked at after that. */
  private async warm(docId: string) {
    const doc = this.store.get('runs', docId) as RunDoc | undefined, r = doc?.runtimeId ? this.opts.runtimes.get(doc.runtimeId, String(doc.orgId)) : undefined
    const sub = r?.cloud && doc?.subscriptionId ? this.store.get('subscriptions', doc.subscriptionId) as Sub | undefined : undefined
    this.compactNow(docId, sub?.kind === 'plan' ? await this.opts.lend(sub, 2 * COMPACT_MS) : {})
  }
  private compactNow(docId: string, lent: Record<string, string>) {
    const doc = this.store.get('runs', docId) as RunDoc | undefined, t = doc && this.store.get('tasks', doc.taskId) as Task | undefined
    if (this.stopped || !doc || !t) return
    const { runs, last } = this.restOf(doc), orgId = String(doc.orgId), now = Date.now(), agent = this.agentNamed(orgId, doc.agent)
    // a run is being started or ended: whose, is not known yet
    if (this.starting.has(t.id) || this.ending.has(t.id)) { this.rest(docId, 5_000); return }
    const at = this.active.get(t.id), config = doc.config as { systemPrompt: string; tools: string[]; mcp: string[]; model: string; thinking: string; permissions: string; environment: string; whole?: boolean; off?: string[]; skills?: string[]; skillsAt?: string }
    if (!agent || !last || last.compacted || last.at + WARM_MS <= now || at && this.store.get('runs', at.runId)?.agent === doc.agent || !this.mayReturn(t, doc)) return
    const there = doc.runtimeId ? this.opts.runtimes.get(doc.runtimeId, orgId) : undefined
    if (doc.runtimeId ? this.opts.runtimes.lackOf(there, 'claude-code', false) : !existsSync(config.environment)) return
    const account = doc.subscriptionId ? this.store.get('subscriptions', doc.subscriptionId) as Sub | undefined : undefined
    if (doc.subscriptionId && (!account || !this.hasCredentials(account, orgId))) return
    const limits = account ?? there?.limits?.['claude-code']
    if (limits && (leftOf(limits, now) <= SPARE || (limits.limitWeek ?? 100) <= SPARE && (limits.resetWeekAt ?? 0) > now)) return
    // everything the cache is kept by is as in the run: the tools and servers, the system prompt, the model and its level
    const id = randomUUID(), runDir = join(this.opts.dataDir, 'runs', id), token = randomBytes(24).toString('base64url'), timeoutMs = COMPACT_MS
    const theirs = config.skillsAt ? there?.engines.find(e => e.engine === 'claude-code') : undefined, own = !!(theirs?.skills?.length || theirs?.mcp?.length)
    const away: Place | undefined = there && { ...this.opts.runtimes.place(there, id, config.environment, basename(config.environment), undefined, basename(this.skillsHome(orgId, t.id, agent.name))), ...(own ? { own } : {}) }
    if (away && away.cwd !== config.environment) return   // the program was put elsewhere since: its sessions are by the folder
    const allowed = (this.store.list('connectors', [orgId]) as unknown as Connector[]).filter(c => config.mcp.includes(c.name) && !c.builtin)
    const { connectors, keyless } = there ? this.withheldFrom(agent, orgId, there, allowed) : { connectors: allowed, keyless: false }
    const guarded = byStranger(this.store, t), { mcp, env: mcpKeys } = this.mcpOf(token, connectors, there?.url, there && 'claude-code'), secrets = this.valuesOf(agent, orgId, connectors, keyless)
    const env: Record<string, string> = { ...this.engineEnv(agent, orgId, account, runDir, !!away, keyless), ...mcpKeys, ...lent, ...(there?.cloud ? { IS_SANDBOX: '1' } : {}) }
    const home = away ? join(runDir, 'home') : config.skillsAt
    const skills = config.skillsAt && home ? this.laySkills(home, 'claude-code', (this.store.list('skills', [orgId]) as Array<Doc & SkillFiles>).filter(s => config.skills?.includes(s.name))) ?? (own ? home : undefined) : undefined
    const engineRun: EngineRun = {
      engine: 'claude-code', compact: true, cwd: config.environment, away: !!away, model: config.model, systemPrompt: config.systemPrompt, prompt: this.inSpeech(t, COMPACT), ...(config.whole ? { without: toolsOff(config.off), root: there ? !!there.admin && !there.cloud : isAdmin() && !process.env.IS_SANDBOX } : { tools: config.tools }),
      readOnly: config.permissions === PERM['read-only'], bypass: config.permissions === PERM.bypass, guarded, thinking: (Object.keys(LEVEL_NAMES) as Level[]).find(l => LEVEL_NAMES[l] === config.thinking),
      mcp, env, secrets, resume: doc.sessionId, before: this.sessionTotal(t.id, orgId, doc.sessionId!), timeoutMs,
      ...(away ? {} : { sandbox: this.box(account, runDir, orgId), transcriptFrom: sizeOf(transcript(env.CLAUDE_CONFIG_DIR, doc.sessionId!)) }), ...(skills ? { skills } : {}),
    }
    const newest = runs.reduce((a, b) => lastAt(b) > lastAt(a) ? b : a, doc)
    const k: Kept = { taskId: t.id, docId: newest.id, stepId: String(doc.stepId), token: hashToken(token), runDir, started: now, subId: account?.id, entry: newest.entries.length - 1, compact: true, ...(away ? { remote: away } : {}), base: { turns: 0, usd: 0 }, ...this.sealed(secrets),
      engine: { engine: 'claude-code', cwd: engineRun.cwd, model: engineRun.model, timeoutMs, before: engineRun.before, resume: engineRun.resume, transcriptFrom: engineRun.transcriptFrom, skills, mcp: Object.keys(mcp), configDir: env.CLAUDE_CONFIG_DIR } }
    this.store.db.prepare(`INSERT INTO run_tokens (token, task_id, run_id, org_id, expires_at) VALUES (?, ?, ?, ?, ?)`).run(k.token, t.id, k.docId, orgId, now + timeoutMs + 60_000)
    try {
      for (const d of [runDir, this.liveDir(id)]) mkdirSync(d, { recursive: true, mode: 0o700 })
      writeFileSync(join(this.liveDir(id), 'run.json'), JSON.stringify(k), { mode: 0o600 })
      this.compact(k, engineRun)
      if (plantedIn(runDir)) writeFileSync(join(this.liveDir(id), 'run.json'), JSON.stringify({ ...k, planted: plantedIn(runDir) }), { mode: 0o600 })
    } catch (e) { this.compactOver(k); throw e }
  }

  /** Starts the compaction, or goes on reading one the last server began. One that fails leaves the session as it was. */
  private compact(k: Kept, run: EngineRun, back = false) {
    const session = k.engine.resume!, account = k.subId ? this.store.get('subscriptions', k.subId) as Sub | undefined : undefined
    if (back) replant(k.runDir, k.planted)
    const running = startEngine({ ...run, onLimits: this.limitsTo(account, k.remote?.runtimeId, 'claude-code') }, this.live(k, back), new TurnLog(k.engine.model, []), () => {})
    // the clocks are the machine's: one that went off in the middle holds the task's next run no longer than this
    const late = k.remote && setTimeout(() => running.stop(), Math.max(0, k.started + COMPACT_MS + 30_000 - Date.now()))
    const done = running.done.then(res => {
      if (this.stopped) return
      this.store.tx(() => this.compacted(k, res, account))
      this.compactOver(k)
    }).catch(e => this.log(`compaction of ${k.docId}: ${e?.stack ?? e}`)).finally(() => { clearTimeout(late); this.compacting.delete(session) })
    this.compacting.set(session, { taskId: k.taskId, agent: String(this.store.get('runs', k.docId)?.agent), running, done })
  }
  private compactOver(k: Kept) {
    this.store.db.prepare(`DELETE FROM run_tokens WHERE token = ?`).run(k.token)
    sweepLogin(k.runDir)
    for (const d of [k.runDir, this.liveDir(basename(k.runDir)), ...k.engine.skills ? [k.engine.skills] : []]) rmSync(d, { recursive: true, force: true })
  }

  /** What it cost and left goes onto the session's last run, as one more turn. */
  private compacted(k: Kept, res: Awaited<Running['done']>, account?: Sub) {
    const c = res.ok ? res.compact : undefined, doc = this.store.get('runs', k.docId) as RunDoc | undefined, t = this.store.get('tasks', k.taskId) as Task | undefined
    this.log(`compacted ${k.docId} ok=${!!c} usd=${res.usd.toFixed(4)}${c ? ` ${c.inTok} -> ${c.to}` : ` error=${(res.error ?? 'not summed up').slice(0, 200)}`}`)
    if (!c && !res.usd) return
    const share = planShare(account, res.usd), tokens = c ? c.inTok + c.outTok : 0
    if (t) this.store.patch('tasks', t.id, { costUsd: round((t.costUsd ?? 0) + res.usd), tokens: (t.tokens ?? 0) + tokens, ...(share ? addShare(t, share) : {}) }, 'runner')
    if (!doc) return
    const turn: Turn = { n: doc.turns.length + 1, at: k.started, ms: res.at - k.started, inTok: c?.inTok ?? 0, cached: c?.cached ?? 0, outTok: c?.outTok ?? 0, usd: res.usd, entry: k.entry,
      input: [{ kind: 'user', body: COMPACT() }], output: c ? [{ kind: 'text', body: c.summary }] : [], ...(c ? { compacted: c.to } : {}) }
    this.store.patch('runs', doc.id, { usd: round((doc.usd ?? 0) + res.usd), ...(share ? addShare(doc, share) : {}), ...(res.total ? { total: res.total } : {}), turns: [...doc.turns, turn],
      ...(c ? { entries: doc.entries.map((e, i) => i === k.entry ? { ...e, compacted: true as const } : e) } : {}) }, 'runner')
  }

  /** Why a session is not worth continuing: its cache is surely gone and it is large. Codex does not say how long it keeps one. */
  private coldSession(r: RunDoc): string | undefined {
    if (r.engine !== 'claude-code') return undefined
    const { runs, size } = this.restOf(r), idle = Date.now() - Math.max(...runs.map(lastAt))
    return idle > CACHE_MS && size > largeTokens() ? rec('events.runner.new_session_a_break_of', { round: Math.round(idle / 3_600_000), round2: Math.round(size / 1000) }) : undefined
  }

  private nextOf(flow: Flow, stepId: string): string {
    const look = lookAfter(flow, stepId)?.id   // only for work its agent sends there
    const e = flow.edges.find(x => x.source === stepId && x.target !== look && flow.nodes.some(n => n.id === x.target && n.data.kind !== 'trigger'))
    return e?.target ?? 'done'
  }

  /** Where a task goes after this step: returned work that came to have its executor chosen again goes on to the step it was returned to. */
  private afterStep(flow: Flow, stepId: string, t: Task): string {
    return stepId === t.chosenAt && flow.nodes.some(n => n.id === t.returnTo) ? t.returnTo! : this.nextOf(flow, stepId)
  }
  /** The step where the executor was chosen, when it is on the way to `to`. */
  private choseBefore(flow: Flow, steps: Node[], to: string, chosenAt?: string): string | undefined {
    const place = new Map(steps.map((s, i) => [s.id, i])), before = new Set([to])
    for (const id of before) for (const e of flow.edges) if (e.target === id && (place.get(e.source) ?? Infinity) < place.get(id)!) before.add(e.source)
    return steps.find(s => s.id === chosenAt && s.id !== to && before.has(s.id) && s.data.kind === 'step' && !s.data.disabled)?.id
  }

  private async run(t: Task, pick: { sub?: Sub; poolId?: string; runtime?: Runtime }): Promise<void> {
    const flow = this.store.get('flows', t.flowId) as Flow
    const call = t.agentRun?.call
    // a call can come on any step, «Завершено» too
    const node: Node = flow.nodes.find(n => n.id === t.stepId) ?? { id: t.stepId, data: { kind: 'end', title: t.stepId === 'done' ? tr('shared.flow_edit.done') : t.stepId } }
    const project = this.store.get('projects', t.projectId) as Project
    const orgId = project.orgId
    const agent = (call ? this.agentNamed(orgId, call.agent) : this.agentFor(flow, node, t))!
    if (call && !agent) { this.endCall(t, {}, rec('events.runner.will_not_answer_there_is', { agent: call.agent }), 'runner'); return }
    // its step was cut or deleted while the task stood in the queue
    if (!agent) { this.patchTask(t.id, { agentRun: undefined, state: 'queued' }, GONE); return }
    const tid = taskId(project, t)
    // its session is being compacted: two at once would part it
    const busy = [...this.compacting.values()].filter(c => c.taskId === t.id && c.agent === agent.name)
    if (busy.length) {
      await Promise.all(busy.map(c => c.done))
      const x = this.store.get('tasks', t.id) as Task | undefined
      // moved, stopped or asked another thing meanwhile: the queue has it anew
      if (!this.stopped && x?.stepId === t.stepId && x.agentRun?.status === 'queued' && x.agentRun.call?.comment === call?.comment) return this.run(x, pick)
      this.pump(); return
    }
    const runId = randomUUID()
    const runDir = join(this.opts.dataDir, 'runs', runId)
    mkdirSync(runDir, { recursive: true, mode: 0o700 })
    const guarded = byStranger(this.store, t)   // once for the whole start: the folder and the tools go together
    // none unless a person set one
    const timeoutMs = agent.limitsOn !== false && agent.timeoutMin ? agent.timeoutMin * 60_000 : undefined
    let cwd: string, lent: Record<string, string> = {}
    // what another machine works on comes back into this folder, so it is always the task's own one
    try {
      if (pick.runtime?.cloud && pick.sub?.kind === 'plan') lent = await this.opts.lend(pick.sub, (timeoutMs ?? LEND_MS) + 300_000)
      cwd = await this.workspace(project, t, pick.runtime ? { ...agent, isolation: undefined } : agent, tid, guarded, pick.runtime?.id) } catch (e) { rmSync(runDir, { recursive: true, force: true }); throw e }
    const code = checkoutIn(cwd), away = pick.runtime && this.opts.runtimes.place(pick.runtime, runId, cwd, code === cwd ? basename(cwd) : `${t.id}-files`, code, basename(this.skillsHome(orgId, t.id, agent.name)))
    if (away && t.repo && !guarded && !code) { rmSync(runDir, { recursive: true, force: true }); throw new Error(rec('events.runner.the_tasks_code_is_not', { repo: t.repo })) }
    /** A text for the agent, with every folder as it is where the agent works. */
    const there = (s: string) => away ? moved(s, pairsOf(runDir, away)) : s
    const filesDir = join(runDir, 'files'), laid = namedIn(t)
    try { await this.opts.files.lay(laid, orgId, filesDir) } catch (e) { rmSync(runDir, { recursive: true, force: true }); throw e }
    // the task as it is now; undefined: moved, stopped or started anew while the folder (or the handoff) was made
    const still = () => {
      const x = this.store.get('tasks', t.id) as Task | undefined
      // another code or another machine was chosen meanwhile: the run starts again, there
      if (x && (x.repo !== t.repo || x.agentRun && x.runtime !== t.runtime)) { rmSync(runDir, { recursive: true, force: true }); this.enqueue(t.id); return undefined }
      if (!this.stopped && x?.stepId === t.stepId && x.agentRun?.status === 'queued' && x.agentRun.call?.comment === call?.comment && (call || this.agentFor(flow, node, x)?.name === agent.name)) return x as Task & { agentRun: AgentRun }
      rmSync(runDir, { recursive: true, force: true }); this.pump(); return undefined
    }
    const now = still()
    if (!now) return
    // what was said while the folder was made is in this prompt; what comes after is news to the next one
    t = now
    const read = Date.now()

    const off = (name: string) => !!agent.contextOff?.includes(`skill:${name}`)
    const orgSkills = this.store.list('skills', [orgId]) as Array<Doc & SkillFiles>
    // the agent's skills are the engine's own, in the run's folder (`laySkills`), where it can use them all: Claude Code with
    // its whole set of tools (a list of its own has no Skill), Codex but a stranger's; else the system prompt lists them.
    // The step's own skill comes whole in the step's message
    const native = !guarded && (agent.engine === 'codex' || agent.engine === 'claude-code' && !agent.tools && agent.permissions !== 'read-only')
    const index = (agent.skills ?? []).filter(s => !off(s)).map(s => orgSkills.find(x => x.name === s)).filter((s): s is NonNullable<typeof s> => !!s)
    // on another machine it also works by the person's own skills and MCP servers there, which win over the studio's of the same name
    const theirs = native && agent.permissions !== 'read-only' ? pick.runtime?.engines.find(e => e.engine === agent.engine) : undefined
    if (away) away.own = !!(theirs?.skills?.length || theirs?.mcp?.length) || undefined
    const stepName = !call && node.data.skill && !off(node.data.skill) ? node.data.skill : undefined
    const stepThere = !!stepName && !!theirs?.skills?.includes(stepName), stepSkill = stepThere ? undefined : orgSkills.find(x => x.name === stepName)
    const steps = flow.nodes.filter(n => n.data.kind !== 'trigger')
    const next = this.afterStep(flow, node.id, now)
    const nextTitle = next === 'done' ? tr('shared.flow_edit.done') : flow.nodes.find(n => n.id === next)?.data.title
    const look = lookAfter(flow, node.id)
    const instruction = node.data.prompt || node.data.subtitle || ''
    // nothing of one task or step in here: the same text for every run of this agent in this cycle, so it stays cached;
    // a call is no step, so a session a call starts has no cycle rules
    const rules = cycleRules(flow.name, steps.map(s => [s.id, s.data.title, s.data.subtitle]))
    const words = [
      agent.systemPrompt?.trim() || tr('prompts.runner.you_are', { agentName: agent.name }),
      // the project's own rules, for every agent at work in it
      project.prompt?.trim() && tr('prompts.runner.project', { prompt: project.prompt.trim() }),
      // then the cycle's: from the general to the particular, each added to those above, a call on its task too
      flow.prompt?.trim() && tr('prompts.runner.rules_of_the_cycle', { prompt: flow.prompt.trim() }),
      !native && skillIndex(index.map(s => ({ name: s.name, description: skillAbout(s) }))),
      call ? VISIBLE() : rules,   // a call has no cycle, but nothing out of the audit holds there too
    ].filter(Boolean).join('\n\n')
    const systemPrompt = answersIn(words, agent.systemPrompt, project.prompt, flow.prompt)
    // a session goes on only where it was: in its account, and in its folder (the task's code may have turned out to be elsewhere)
    const sameSub = (r: RunDoc) => (r.subscriptionId ?? '') === (pick.sub?.id ?? '') && (r.runtimeId ?? '') === (pick.runtime?.id ?? '')
    const inPlace = (r: RunDoc) => { const at = (r.config as { environment?: string } | undefined)?.environment; return !at || at === (away?.cwd ?? cwd) }
    const asked = t.agentRun?.answered ? this.waitingRun(t) : undefined
    const answered = asked && asked.waiting && asked.stepId === node.id && asked.agent === agent.name && asked.engine === agent.engine && asked.sessionId && sameSub(asked) && inPlace(asked) ? asked : undefined
    const halted = call ? undefined : this.stoppedRun(now, agent, orgId)
    const stoppedRun = halted && sameSub(halted) && inPlace(halted) ? halted : undefined
    // the limit ended the work and another account or machine goes on with it: its session stays behind, what it left does not
    const left = halted && !stoppedRun && outOfLimit(halted) ? rec('events.runner.new_session_the_last_one', { subscriptionId: !!((halted.subscriptionId ?? '') !== (pick.sub?.id ?? '')) }) : undefined
    // «Новая сессия»: this step gets a session of its own; the agent's later steps go on in the shared one
    const alone = !call && !!node.data.fresh
    const last = !call && !stoppedRun && !left && !answered && !alone && agent.lifetime !== 'static' ? this.taskSession(t, agent, orgId) : undefined
    const own = last && inPlace(last) && sameSub(last) ? last : undefined
    const people = this.people(orgId)
    const lines = (cs: NonNullable<Task['comments']>) => linesOf(people, cs)
    // what a session has not heard: everything said after it ended, and what others wrote while it was at work (a prompt is
    // written once, at the start of an entry, so a message sent meanwhile was never in it)
    const heard = (r: RunDoc) => new Set(this.runsOf(t.id, orgId).filter(x => x.id === r.id || x.sessionId && x.sessionId === r.sessionId).flatMap(x => x.entries.flatMap(e => e.took ?? [])))
    const unheard = (r: RunDoc) => {
      const known = heard(r), began = Math.max(0, ...r.entries.map(e => Number(e.at) || 0)), ended = lastAt(r)
      return (t.comments ?? []).filter(c => !known.has(c.id) && (c.at > ended || c.at > began && (c.by !== agent.name || c.via)))   // `via`: the same agent wrote it from another task
    }
    // a run that a person's message started answers under that message, where the person looks; so does the next try after such a run failed or was stopped. A step's own report stays apart
    const lastTry = call ? undefined : this.runsOf(t.id, orgId).find(r => !r.call && r.stepId === node.id)
    const reply = answered ? unheard(answered).filter(c => c.by !== agent.name).at(-1)?.id
      : lastTry?.status === 'failed' || lastTry?.status === 'stopped' ? lastTry.entries.at(-1)?.reply : undefined
    // what a new session is told: every word of a person, and of the agents' the latest
    const names = new Set((this.store.list('agents', [orgId]) as Agent[]).map(a => a.name))
    const said20 = (t.comments ?? []).filter((c, i, all) => !names.has(c.by) || i >= all.length - 20)
    const thread = lines(said20)
    // a static agent continues its last session on this task; so does a called agent that has one
    const found = stoppedRun ?? answered ?? own ?? (call || agent.lifetime === 'static' && !alone
      ? this.runsOf(t.id, orgId).find(r => r.agent === agent.name && r.sessionId && r.engine === agent.engine && sameSub(r) && inPlace(r) && (call || !r.fresh))
      : undefined)
    // a large session gone cold, or one that is lost, is not continued: a new one gets what it left behind
    const cold = left ?? (found && (found.sessionId === now.agentRun.lost ? rec('events.runner.new_session_the_previous_one') : this.coldSession(found)))
    const prior = cold ? undefined : found
    const branch = cold && checkoutIn(cwd) ? await branchPart(checkoutIn(cwd)!, { dataDir: this.opts.dataDir, appDir: APP_DIR }).catch(e => { this.log(`handoff ${tid}: ${e?.message ?? e}`); return '' }) : ''
    if (cold && !still()) return
    const handoff = !cold ? '' : '\n\n' + [COLD(),
      halted && (stoppedRun || left) ? tr('prompts.runner.the_step_was_in_the', { dataTitle: node.data.title, halted: !!(outOfLimit(halted)) }) : '',
      answered ? tr('prompts.runner.you_were_waiting_for_an', { answeredLength: !!(unheard(answered).length), ANSWERED: (unheard(answered).length) ? ANSWERED() : '' }) : '', branch].filter(Boolean).join('\n\n')
    const resumed = call ? undefined : prior
    // what happened since: the agent's own replies too, when it wrote them in another session (a step «Новая сессия»)
    const fresh = resumed ? unheard(resumed).slice(-20) : []
    // a step with a session of its own starts with the branch: its commits, files and the way back
    const brief = alone && !found && checkoutIn(cwd) ? await briefPart(checkoutIn(cwd)!, { dataDir: this.opts.dataDir, appDir: APP_DIR }).catch(e => { this.log(`brief ${tid}: ${e?.message ?? e}`); return '' }) : ''
    if (alone && !still()) return
    // the run doc a continued invocation adds to: an answer's, a static agent's; a task session's step gets its own
    const reuse = prior && prior !== own && (call || !prior.call) ? prior : undefined
    // every message that calls this agent by now is in this prompt and gets one answer, under the last of them
    const askIds = new Set(call ? [call.comment, ...call.also ?? [], ...(now.calls ?? []).filter(c => c.agent === agent.name).map(c => c.comment)] : [])
    const asking = (t.comments ?? []).filter(c => askIds.has(c.id))
    // asked in a thread: the agent reads that thread whole, and its answer goes there
    const where = asking.at(-1)?.thread, side = where ? (t.comments ?? []).filter(c => (c.id === where || c.thread === where) && !askIds.has(c.id)) : []
    const sideBlock = side.length ? tr('prompts.runner.you_were_asked_in_a', { concat: lines(side.slice(0, 1).concat(side.slice(1).slice(-20))) }) : ''
    const callNew = call && prior ? unheard(prior).filter(c => c.by !== agent.name && !askIds.has(c.id)).slice(-20) : []
    // the messages this prompt carries: the run has them from here on, which is what «получил» in the thread means
    const took = [...new Set([...(prior ? (call ? callNew : fresh) : said20).map(c => c.id), ...asking.map(c => c.id)])]
    // the step's skill goes whole into a session once; a later step with the same skill only names it, unless the session was summed up
    const inSession = prior?.sessionId ? this.runsOf(t.id, orgId).filter(r => r.sessionId === prior.sessionId) : []
    const had = inSession.some(r => (r.config as { stepSkill?: string } | undefined)?.stepSkill === stepName) && !inSession.some(r => r.entries.some(e => e.compacted))
    const skillPart = stepThere ? tr('prompts.runner.the_steps_skill_it_is', { stepName })
      : stepName && !stepSkill ? tr('prompts.runner.the_steps_skill_is_not', { stepName })
      : stepSkill ? (had ? tr('prompts.runner.the_steps_skill_its_text', { stepSkillName: stepSkill.name }) : tr('prompts.runner.the_steps_skill', { stepSkillName: stepSkill.name, body: skillText(stepSkill.body) })) : ''
    // summed up since it was last told anything: what came word for word comes again
    const summed = !!inSession.flatMap(r => r.entries).sort((a, b) => a.at - b.at).at(-1)?.compacted
    // a resumed session runs on the system prompt it started with (checked 2026-12-11: `claude -p --resume` keeps the first
    // --append-system-prompt and ignores a new one), so that one goes again and the audit shows no new system block
    const sessionSystem = prior ? String((prior.config as { systemPrompt?: string } | undefined)?.systemPrompt ?? systemPrompt) : systemPrompt
    const limits = agent.limitsOn === false ? '' : limitsLine(agent)
    // what the one who chose this agent tells it about the task, once a session
    const choice = now.returnTo ? undefined : pickOf(now), hint = choice?.agent === agent.name && choice.hint && !prior?.entries.some(e => e.at > choice.at) ? tr('prompts.runner.a_hint_for_the_task', { by: choice.by, hint: choice.hint }) : ''
    const past = forecast(this.store, orgId, flow.id, node.id)
    // Claude keeps the first system prompt. A session started in discussion needs the cycle on its first step.
    const stepPart = [resumed?.call || summed && !sessionSystem.includes(rules.split('\n')[0]) ? rules : '', instruction ? tr('prompts.runner.instruction_of_the_step', { dataTitle: node.data.title, instruction }) : '', skillPart, hint, guarded ? '' : this.placesPart(orgId, pick.runtime), tr('prompts.runner.at_the_start_before_any', { past: !!(past), typical: (past) ? past.typical : '', low: (past) ? past.low : '', high: (past) ? past.high : '' }), `${stepEnd(nextTitle ?? next, look?.data.title, acceptance(flow as unknown as Scheme)?.data.title)}${limits ? `\n${limits}` : ''}`].filter(Boolean).join('\n\n')
    // the step's skill may have changed while the session stood: then its text comes with the answer or the restart
    const newSkill = had ? '' : `\n\n${stepPart}`
    const known = (but?: string) => usedRepos(this.store, orgId).map(u => u.repo).filter(r => r !== but && !t.repoNot?.includes(r)).slice(0, 8)
    // the task as it is now: its text may have been changed while the folder was made; a file that came meanwhile is not in the folder
    const given = { ...now, files: now.files?.filter(f => laid.includes(f.id)) }, told = toldOf(given)
    const text = textOf(tid, given)
    const news = !!prior && !this.knowsText(given, prior, orgId)
    const about = `${text}${checklistPart(given.checklist)}${wrongCode(t.repo, t.repo && !t.repoBy ? { known: known(t.repo) } : undefined)}`
    const search = !guarded && !t.repo && !code ? `\n\n${findCode(project.name, cwd, known(), this.earlier(project, t), t.repoNot)}` : ''
    const part = call ? { ...this.callPart(now, orgId, agent.name), go: asking.length && asking.every(byHand) ? this.goPart(now) : undefined } : {}
    const composed = call
      ? tr('prompts.runner.you_were_asked', { prior: !!(prior), tid: (prior) ? callBlock(tid, node.data.title, part) : '', callNewLength: !!((prior)) && !!(callNew.length), callNew: (prior) && (callNew.length) ? lines(callNew) : '', about: !(prior) ? about + handoff : '', thread: !!(!(prior)) && !!(thread), thread2: !(prior) && (thread) ? thread : '', tid2: !(prior) ? callBlock(tid, node.data.title, part) : '', sideBlock, asking: lines(asking) || tr('prompts.runner.message_deleted') })
      : stoppedRun && prior
      ? tr('prompts.runner.in_the_middle_of_the', { stoppedRun: !!(outOfLimit(stoppedRun)), dataTitle: node.data.title, tid, newSkill, freshLength: !!(fresh.length), fresh: (fresh.length) ? lines(fresh) : '' })
      : answered && prior && now.agentRun.note
      ? `${now.agentRun.note}${newSkill}`
      : answered && prior
      ? tr('prompts.runner.continue_the_step', { freshLength: !!(fresh.length), tid: (fresh.length) ? tid : '', fresh: (fresh.length) ? lines(fresh) : '', ANSWERED: (fresh.length) ? ANSWERED() : '', tid2: !(fresh.length) ? tid : '', dataTitle: node.data.title, newSkill })
      : resumed
      ? tr('prompts.runner.the_task_moved_to_the', { tid, dataTitle: node.data.title, stepPart, freshLength: !!(fresh.length), fresh: (fresh.length) ? lines(fresh) : '' })
      : tr('prompts.runner.step', { about, search, handoff, brief: brief && `\n\n${brief}`, dataTitle: node.data.title, stepPart, thread: !!(thread), thread2: (thread) ? thread : '' })

    const why = now.agentRun.why ?? rec('events.runner.the_task_came_to_the', { dataTitle: node.data.title })
    // a session started on the old rules used these tools on its own task: say how that goes now
    const stale = prior && /task_(get|comment|move)/.test(sessionSystem) ? tr('prompts.runner.for_your_own_task_task', { call: call || resumed && !answered && !stoppedRun ? '' : ` ${stepEnd(nextTitle ?? next, look?.data.title, acceptance(flow as unknown as Scheme)?.data.title)}` }) : ''
    // a continued session is told a changed title or description before anything else
    const changed = news ? tr('prompts.runner.the_tasks_title_or_description', { text })
      : summed ? tr('prompts.runner.the_session_was_compacted_the', { text, checklist: checklistPart(given.checklist) }) : ''
    const allowed = (this.store.list('connectors', [orgId]) as unknown as Connector[]).filter(c => (agent.mcp ?? []).includes(c.name) && !c.builtin)
    const { connectors, keyless, withheld } = pick.runtime ? this.withheldFrom(agent, orgId, pick.runtime, allowed) : { connectors: allowed, keyless: false, withheld: '' }
    const { text: drawn, images: pictures } = this.illustrate(tr('prompts.runner.changed_prior_the_task_s', { changed: changed + stale + composed, prior: !!(prior && laid.length), filesDir: (prior && laid.length) ? filesDir : '', guarded: guarded ? `\n\n${GUARDED()}` : '', withheld: !!(withheld), withheld2: (withheld) ? withheld : '' }), orgId, filesDir), sent = there(drawn)
    const input: Block[] = prior ? [{ kind: 'user', body: sent }] : [{ kind: 'system', body: systemPrompt }, { kind: 'user', body: sent }]
    // no list of its own: everything the engine has, but what a person took away
    const without = toolsOff(agent.contextOff), tools = (agent.tools ?? (guarded ? [...SAFE_TOOLS] : undefined))?.filter(x => !without.includes(x) && (!guarded || SAFE_TOOLS.has(x)))
    const doc: Doc = reuse ? structuredClone(reuse) as Doc : {
      id: runId, orgId, taskId: t.id, flowId: flow.id, stepId: node.id, agent: agent.name, step: node.data.title, engine: agent.engine, ...(call ? { call: true } : {}), ...(alone ? { fresh: true } : {}),
      config: { model: agent.model, thinking: '', permissions: PERM[guarded ? 'read-only' : agent.permissions ?? 'auto'] ?? '', environment: away?.cwd ?? cwd, ...(pick.runtime ? { runtime: pick.runtime.name } : {}),
        lifetime: lifetimeOf(agent, alone), systemPrompt: sessionSystem, tools: tools ?? [], ...(tools ? {} : { whole: true }), mcp: ['sdlc', ...connectors.map(c => c.name)],
        skills: [...new Set([...(stepSkill || stepThere ? [stepName!] : []), ...index.map(s => s.name)])], off: agent.contextOff ?? [] },
      entries: [], turns: [], startedAt: Date.now(),
    }
    if (stepSkill) (doc.config as { stepSkill?: string }).stepSkill = stepSkill.name
    else if (reuse) delete (doc.config as { stepSkill?: string }).stepSkill   // the text was not given: it is not `had` next time
    const account = pick.sub
    if (account) doc.subscriptionId = account.id
    if (pick.runtime) doc.runtimeId = pick.runtime.id
    const entries = doc.entries as RunDoc['entries'], thinking = this.levelFor(agent, now)
    for (const e of entries) e.thinking ??= (doc.config as { thinking?: string }).thinking   // written before an entry had its own
    entries.push({ at: read, thinking: levelName(thinking), ...(took.length ? { took } : {}), ...(reply ? { reply } : {}), told, ...(news ? { news } : {}), why: cold ? `${why}, ${cold}` : answered || stoppedRun ? rec('events.runner.session_continued', { why }) : own ? rec('events.runner.the_tasks_session_continued', { why }) : prior ? rec('events.runner.session_continued_2', { why })
      : alone ? rec('events.runner.new_session', { why }) : last ? rec('events.runner.new_session_2', { why, last: !!(!inPlace(last)), subscriptionId: !!(!(!inPlace(last))) && !!(last.subscriptionId !== account?.id) }) : why })
    const priorTurns = (doc.turns as unknown[]).length
    const turnLog = new TurnLog(agent.model, input, entries.length - 1, priorTurns)
    const box = this.box(account, runDir, orgId)
    if (reuse && stepSkill) (doc.config as { skills: string[] }).skills = [...new Set([...((doc.config as { skills?: string[] }).skills ?? []), stepSkill.name])]
    Object.assign(doc.config as object, { thinking: levelName(thinking), sandbox: !away && sandboxed({ sandbox: box }) ? 'bwrap' : tr('shared.cycle_draft.none') })
    // talk in the thread, in the run whose question stands: it goes on waiting for its answer on the step that asked
    const asks = call && reuse && this.waitingRun(now)?.id === reuse.id
    Object.assign(doc, { status: 'running', stepTime: undefined, error: undefined, ...(asks ? { askedAt: reuse.askedAt ?? reuse.endedAt } : { stepId: node.id, step: node.data.title, waiting: undefined, askedAt: undefined }) })
    if (reuse) doc.dirs = [...(reuse.dirs as string[] ?? []), runId]   // a later call of the same run has a folder of its own: the session may write there again
    if (prior?.sessionId) doc.resumes = prior.sessionId   // for the audit only: `sessionId` is set when the engine has ended
    // what the continued session had counted before this call; the run keeps it, so a call cut short leaves it standing
    const before = prior?.sessionId ? this.sessionTotal(t.id, orgId, prior.sessionId) : undefined
    if (before) doc.total = before
    if (cold && answered) this.store.patch('runs', answered.id, { waiting: undefined }, 'runner')   // the new run has the answer
    const docId = doc.id
    const base: Base = { turns: priorTurns, usd: Number(reuse?.usd ?? 0), limitPct: reuse?.limitPct, weekPct: reuse?.weekPct }
    const publish = this.publisher(doc, base, turnLog, t.id, account?.id)
    publish()

    const token = randomBytes(24).toString('base64url')
    this.store.db.prepare(`INSERT INTO run_tokens (token, task_id, run_id, org_id, expires_at) VALUES (?, ?, ?, ?, ?)`).run(hashToken(token), t.id, docId, orgId, Date.now() + (timeoutMs ?? FOREVER) + 600_000)   // it goes when the run ends
    const clock = now.stepTime ?? { step: node.id, since: Date.now(), work: 0 }
    const timing = call ? {} : { stepTime: { ...clock, ...(!clock.work && this.usual(orgId, flow.id, node.id)), active: Date.now() } }
    const answers = call && asking.length ? { ...call, comment: asking.at(-1)!.id, also: asking.slice(0, -1).map(c => c.id) } : call
    const later = (this.store.get('tasks', t.id) as Task).calls?.filter(c => c.agent !== agent.name || !asking.some(a => a.id === c.comment))
    this.patchTask(t.id, { ...timing, ...(call ? { calls: later?.length ? later : undefined } : {}), agentRun: { ...now.agentRun, ...(answers ? { call: answers } : {}), status: 'running', runId: docId, runtimeId: pick.runtime?.id, wait: undefined, first: undefined, turn: undefined }, state: 'running' }, rec('events.runner.call_agentname_is_answering_in', { call: !!(call), agentName: (call) ? agent.name : '', agentName2: !(call) ? agent.name : '', dataTitle: !(call) ? node.data.title : '', runtime: !!(pick.runtime), runtimeName: (pick.runtime) ? pick.runtime.name : '', withheld: !!((pick.runtime)) && !!(withheld), withheld2: (pick.runtime) && (withheld) ? withheld : '' }), agent.name)

    const { mcp, env: mcpKeys } = this.mcpOf(token, connectors, pick.runtime?.url, away && agent.engine as EngineRun['engine']), secrets = this.valuesOf(agent, orgId, connectors, keyless)
    const skills = native ? this.laySkills(away ? join(runDir, 'home') : this.skillsHome(orgId, t.id, agent.name), agent.engine as EngineRun['engine'], [...new Set([...(stepSkill ? [stepSkill] : []), ...index])]) ?? (away?.own ? join(runDir, 'home') : undefined) : undefined
    Object.assign(doc.config as object, { skillsAt: skills && (away?.home ?? skills) })   // the compaction gives the session the same folder
    const started = Date.now(), engineRun: EngineRun = {
      engine: agent.engine as EngineRun['engine'], cwd: away?.cwd ?? cwd, away: !!away, model: agent.model, systemPrompt: sessionSystem, prompt: sent, ...(pictures.length ? { images: pictures } : {}), tools, without, root: away ? !!pick.runtime!.admin && !pick.runtime!.cloud : isAdmin() && !process.env.IS_SANDBOX,
      readOnly: guarded || agent.permissions === 'read-only', bypass: !guarded && agent.permissions === 'bypass', guarded,
      maxTurns: agent.limitsOn === false ? undefined : agent.maxTurns || undefined, budgetUsd: agent.limitsOn === false ? undefined : agent.budgetUsd || undefined,
      thinking, mcp, secrets, env: { ...this.engineEnv(agent, orgId, account, runDir, !!away, keyless), ...mcpKeys, ...lent, ...(pick.runtime?.cloud ? { IS_SANDBOX: '1' } : {}) }, resume: prior?.sessionId as string | undefined, before, timeoutMs, sandbox: away ? undefined : box,
      ...(process.env.SDLC_IDLE_MS ? { idleMs: Number(process.env.SDLC_IDLE_MS) } : {}),
      ...this.telling(t.id, doc, runDir, away), ...(skills ? { skills } : {}),
      onLimits: this.limitsTo(account, pick.runtime?.id, agent.engine!),
    }
    Object.assign(doc.config as object, { command: engineCommand(engineRun) })
    this.log(`start ${tid} step=${node.id} agent=${agent.name} engine=${agent.engine} model=${agent.model}${account ? ` sub=${account.id}` : ''} cwd=${cwd}`)
    if (engineRun.resume && !away && engineRun.engine !== 'antigravity') engineRun.transcriptFrom = sizeOf(engineRun.engine === 'codex' ? rollout(engineRun.env.CODEX_HOME, engineRun.resume) : transcript(engineRun.env.CLAUDE_CONFIG_DIR, engineRun.resume))
    const kept: Kept = { taskId: t.id, docId, stepId: node.id, token: hashToken(token), runDir, started, reply, subId: account?.id, poolId: pick.poolId, entry: entries.length - 1, base, ...(away ? { remote: away } : {}), ...this.sealed(secrets),
      engine: { engine: engineRun.engine, cwd: engineRun.cwd, model: engineRun.model, maxTurns: engineRun.maxTurns, budgetUsd: engineRun.budgetUsd, timeoutMs, idleMs: engineRun.idleMs, before, resume: engineRun.resume, transcriptFrom: engineRun.transcriptFrom, skills, mcp: Object.keys(mcp), configDir: engineRun.env.CLAUDE_CONFIG_DIR, codexHome: engineRun.env.CODEX_HOME } }
    const live = this.live(kept)
    let running: Running
    try {
      mkdirSync(live.dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(live.dir, 'run.json'), JSON.stringify(kept), { mode: 0o600 })
      running = startEngine(engineRun, live, turnLog, publish)
      if (plantedIn(runDir)) writeFileSync(join(live.dir, 'run.json'), JSON.stringify({ ...kept, planted: plantedIn(runDir) }), { mode: 0o600 })
    } catch (e) {
      Object.assign(doc, { status: 'failed', excused: undefined, error: String((e as Error)?.message ?? e), endedAt: Date.now() }); publish()
      this.store.db.prepare(`DELETE FROM run_tokens WHERE token = ?`).run(hashToken(token))
      sweepLogin(runDir)
      for (const d of [runDir, live.dir, ...skills ? [skills] : []]) rmSync(d, { recursive: true, force: true })
      throw e
    }
    this.active.set(t.id, { running, runId: docId, step: node.id, live: basename(runDir) })
    running.changed()   // while it was being started
    this.starting.delete(t.id)
    // for a server from before `live/`, should this one be rolled back: it ends such a run and starts it again
    if (running.pid) this.patchTask(t.id, { agentRun: { ...(this.store.get('tasks', t.id) as Task).agentRun!, pid: running.pid } })
    await this.finish(kept, doc, turnLog, running, publish)
  }

  /**
   * Writes what the engine has done so far. The only place money is counted: the run costs what its turns do, and the task
   * gets what they added since the last time, so its price grows as the agent works. An addition, not the sum of its runs: a
   * deleted run was paid for too. What was counted is told by the doc itself, so a server that reads the output again adds
   * nothing twice.
   */
  private publisher(doc: Doc, base: Base, log: TurnLog, taskId: string, subId?: string) {
    const account = subId ? this.store.get('subscriptions', subId) as Sub | undefined : undefined, orgId = String(doc.orgId), prior = (doc.turns as unknown[]).slice(0, base.turns)
    let counted = round(Number(doc.usd ?? base.usd) - base.usd), share = { limitPct: Number(doc.limitPct ?? 0) - (base.limitPct ?? 0), weekPct: Number(doc.weekPct ?? 0) - (base.weekPct ?? 0) }
    // Codex's tokens grow with its price; Claude Code tells them at the end
    const tokensOf = (turns: Turn[]) => doc.engine === 'codex' ? turns.reduce((n, x) => n + x.inTok + x.outTok, 0) : 0
    let countedTokens = tokensOf(log.was)
    let estimates = 0
    return () => this.store.tx(() => {
      log.seen()
      if (doc.status === 'running' && estimates !== log.estimates.length) {
        estimates = log.estimates.length
        const task = this.store.get('tasks', taskId) as Task | undefined
        if (task?.stepTime && task.agentRun?.runId === doc.id && !task.agentRun.call) {
          this.store.patch('tasks', taskId, { stepTime: estimated(task.stepTime, log.estimates) }, 'runner')
        }
      }
      const usd = round(log.usd), more = round(usd - counted), tokens = tokensOf(log.turns), extra = tokens - countedTokens
      if (more || extra) {
        countedTokens = tokens
        const now = planShare(account, usd), task = this.store.get('tasks', taskId) as Task | undefined
        const added = now && { limitPct: now.limitPct - share.limitPct, weekPct: now.weekPct - share.weekPct }
        counted = usd; if (now) { share = now; Object.assign(doc, addShare(base, now)) }
        if (task) this.store.patch('tasks', taskId, { costUsd: round((task.costUsd ?? 0) + more), ...(extra ? { tokens: (task.tokens ?? 0) + extra } : {}),
          ...(log.turns.some(x => x.priceUnknown) ? { priceUnknown: true } : {}), ...(added ? addShare(task, added) : {}) }, 'runner')
      }
      doc.usd = round(base.usd + usd)
      this.store.put('runs', { ...doc, turns: [...prior, ...log.turns] }, orgId, 'runner')
    })
  }

  /** Waits for the engine and writes the end of its run, all of it at once: a server that went in the middle does it again whole. */
  private async finish(k: Kept, doc: Doc, log: TurnLog, running: Running, publish: () => void, cut = false) {
    const { runDir } = k, t = this.store.get('tasks', k.taskId) as Task | undefined, orgId = String(doc.orgId), agent = String(doc.agent), call = !!t?.agentRun?.call
    const project = t && this.store.get('projects', t.projectId) as Project | undefined, tid = project && t ? taskId(project, t) : k.taskId
    const res = await running.done.finally(() => {
      const swept = sweepLogin(runDir)
      if (swept.length) this.log(`run ${tid} left ${swept.join(', ')} in its login folder: removed`)
    })
    if (this.stopped) return
    const away = k.remote, recode = res.ok && t ? await this.correctRepo(t.id, orgId, agent, takeRoute(res.text).repo, call ? undefined : away?.here ?? k.engine.cwd, away?.runtimeId).catch(e => ({ no: String(e?.message ?? e) })) : undefined
    // a continued session remembers the folders of its task's earlier runs, gone by now: one it wrote into again is its own too
    const busy = new Set([...this.active.values()].map(a => a.live)), earlier = away ? [] : (this.store.list('runs', [orgId]) as RunDoc[])
      .filter(r => r.taskId === k.taskId).flatMap(r => [r.id, ...r.dirs ?? []]).filter(d => d !== basename(runDir) && !busy.has(d)).map(d => join(this.opts.dataDir, 'runs', d))
    // the files of its report, before its folder goes
    const report: Awaited<ReturnType<Runner['takeFiles']>> = res.ok ? await this.takeFiles(res.text, away ? [away.cwd, away.runDir] : [k.engine.cwd, ...earlier, runDir], orgId, agent, away && join(runDir, 'back')) : { text: res.text, files: [] }
    const trouble = join(this.liveDir(basename(runDir)), 'trouble')
    const note = away && existsSync(trouble) ? readFileSync(trouble, 'utf8') : ''
    if (note) { if (res.ok) report.text = `${note}\n\n${report.text}`; else if (t) this.patchTask(t.id, {}, note) }
    // an agent that took a checkout by itself: the board's next tasks begin from that code
    const here = this.store.get('tasks', k.taskId) as Task | undefined
    if (res.ok && project && here && !call && !here.repo && !byStranger(this.store, here) && here.stepId === k.stepId && (!recode || 'no' in recode)) await this.codeOf(project, here).catch(e => this.log(`repo of ${tid}: ${e?.message ?? e}`))
    if (this.stopped) return
    this.store.tx(() => {
      if (recode && 'take' in recode) recode.take()
      this.end(k, doc, log, res, publish, { call, cut: cut || !!away && res.died, tid, report, refused: recode && 'no' in recode ? [note, recode.no].filter(Boolean).join('\n\n') : undefined, moved: !!recode && 'take' in recode })
    })
    for (const d of [runDir, this.liveDir(basename(runDir)), ...earlier, ...k.engine.skills ? [k.engine.skills] : []]) rmSync(d, { recursive: true, force: true })
    this.rest(k.docId)
    this.pump()
  }

  private end(k: Kept, doc: Doc, log: TurnLog, res: Awaited<Running['done']>, publish: () => void, w: { call: boolean; cut: boolean; tid: string; report: { text: string; files: Attached[]; asks?: Ask[] }; refused?: string; moved: boolean }) {
    const { docId, stepId, reply } = k, { refused } = w, report = refused && !w.call ? { ...w.report, asks: undefined } : w.report, agent = String(doc.agent), orgId = String(doc.orgId)
    const account = k.subId ? this.store.get('subscriptions', k.subId) as Sub | undefined : undefined
    const cancelled = this.active.get(k.taskId)?.runId !== docId
    if (!cancelled) this.active.delete(k.taskId)   // a cancelled run was already taken out; a newer run of the task may be there
    this.store.db.prepare(`DELETE FROM run_tokens WHERE token = ?`).run(k.token)
    if (res.total) doc.total = res.total
    if (res.level) {   // what it did work at, not what it was asked for
      doc.config = { ...doc.config as object, thinking: levelName(res.level) }
      const e = (doc.entries as RunDoc['entries'])[k.entry]
      if (e) e.thinking = levelName(res.level)
    }
    const minutes = (res.at - k.started) / 60_000, cur = this.store.get('tasks', k.taskId) as Task | undefined
    this.log(`end ${w.tid} ok=${res.ok} usd=${res.usd.toFixed(4)} turns=${log.turns.length}${res.error ? ` error=${res.error.slice(0, 200)}` : ''}`)
    // the run's record ends once, however it ended, and readers see it at once
    const close = (fields: Record<string, unknown>) => { Object.assign(doc, { endedAt: Date.now(), sessionId: res.sessionId, excused: undefined, ...fields }); publish() }

    // it ended while the server was away: nobody worked since
    if (cur?.spent?.now?.whose === 'agent' && cur.agentRun?.runId === docId && Date.now() - res.at > 10_000) {
      const spent = passed(cur.spent, res.at)
      this.patchTask(cur.id, { spent: { ...spent, now: { ...spent.now!, whose: 'queue' } } })
    }

    const price = log.turns.some(x => x.priceUnknown) ? rec('events.runner.price_unknown') : `$${res.usd.toFixed(2)}`
    const time = !cancelled && !w.call && cur?.stepTime?.active && cur.stepId === stepId ? cur.stepTime : undefined
    const finished = time && { ...estimated(time, log.estimates), active: undefined, work: workOf(time, res.at) }
    const usage = cur ? { ...(log.turns.some(x => x.priceUnknown) && { priceUnknown: true }), ...(finished && { stepTime: finished }), ...(doc.engine === 'codex' ? {} : { tokens: (cur.tokens ?? 0) + res.tokens }), workMin: round((cur.workMin ?? 0) + minutes, 1) } : {}
    if (cancelled || !cur || cur.stepId !== stepId) {
      const byHand = this.byHand.delete(docId)
      close({ ...(byHand ? { status: 'stopped' } : { status: 'failed', error: MOVED, excused: 'moved' }), sessionId: res.sessionId ?? doc.sessionId })
      if (cur) this.patchTask(cur.id, usage)
      return
    }
    if (w.cut && !res.ok) {
      close({ status: 'failed', error: CUT })
      this.patchTask(cur.id, usage)
      this.oweAgain(this.store.get('tasks', cur.id) as Task)
      return
    }
    const spent = !res.ok ? this.limitsTo(account, k.remote?.runtimeId, k.engine.engine) : undefined, empty = spent ? parseLimitError(res.error, res.at) : undefined
    const beforeWork = !res.tokens && !log.turns.some(t => t.inTok || t.outTok || t.output.some(b => b.kind !== 'text'))
    const reason = !res.ok && !empty && beforeWork ? accountRefusal(res.error) : undefined
    if (account && reason) {
      this.store.patch('subscriptions', account.id, { refusal: refusedAgain(account.refusal, reason, k.started) }, 'server')
      if (k.poolId) {
        close({ status: 'failed', error: res.error, excused: 'refused' })
        this.patchTask(cur.id, { ...usage, state: 'queued', agentRun: { ...cur.agentRun!, status: 'queued', runId: undefined, pid: undefined } },
          rec('events.runner.the_subscription_looking_for_another', { accountName: account.name, reason }))
        this.enqueue(cur.id)
        return
      }
    }
    if (account?.refusal && res.ok && k.started >= account.refusal.retryAt - REFUSAL_DELAY) this.store.patch('subscriptions', account.id, { refusal: undefined }, 'server')
    if (empty && (beforeWork || (cur.agentRun?.limits ?? 0) < 3)) {
      // the account ran out mid-task: it counts as empty until its reset, and the task waits for another account or that time
      close({ status: 'failed', error: res.error, excused: 'limit' })
      spent!(empty)
      const until = empty.reset5hAt ?? empty.resetWeekAt!
      this.patchTask(cur.id, { ...usage, state: 'queued', agentRun: { ...cur.agentRun!, status: 'queued', runId: undefined, pid: undefined, limits: (cur.agentRun?.limits ?? 0) + 1, ...(cur.agentRun?.call ? {} : { resume: true, why: rec('events.runner.the_work_was_interrupted_by') }) } },
        rec('events.runner.has_used_up_limit_until', { account: !!(account), accountName: (account) ? account.name ?? account.id : '', getName: !(account) ? this.store.get('runtimes', k.remote!.runtimeId)?.name ?? '' : '', x: asRecord(() => date(until, { day: 'numeric', month: 'short', ...(new Date(until).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit' })) }))
      this.enqueue(cur.id)
      return
    }
    if (!res.ok && cur.agentRun && k.engine.resume && LOST.test(res.error ?? '')) {
      // the session is gone: the same question or step goes to a new one, with the handoff; that one resumes nothing, so it is tried once
      close({ status: 'failed', error: res.error, sessionId: k.engine.resume })
      this.patchTask(cur.id, { ...usage, state: 'queued', agentRun: { ...cur.agentRun, status: 'queued', runId: undefined, pid: undefined, lost: k.engine.resume } }, rec('events.runner.s_previous_session_is_gone', { agent, call: !!(cur.agentRun.call) }))
      this.enqueue(cur.id)
      return
    }
    if (!res.ok && cur.agentRun?.call) {
      close({ status: 'failed', error: res.error })
      this.endCall(cur, usage, rec('events.runner.could_not_answer_2', { agent, error: cause(res.error) }), agent)
      return
    }
    if (!res.ok) {
      close({ status: 'failed', error: res.error })
      this.patchTask(cur.id, { ...usage })
      const error = cause(res.error)
      this.failTask(this.store.get('tasks', cur.id) as Task, error, rec('events.runner.agent_did_not_finish', { agent, error }))
      return
    }
    // one output per step: the final reply is the step's thread comment (the agent has no other way to write there)
    const taken = takeRoute(w.call ? report.text : report.text.replace(estimateLine, '\n').trim())
    const { text: rest, named } = w.call ? { text: taken.text } : takePick(taken.text)
    taken.text = rest
    // a repository that cannot be taken leaves the question with the person: that alone, or the agent's «ничего не нужно» stands beside it
    const said = refused && !w.call ? refused : [taken.text, refused].filter(Boolean).join('\n\n')
    const route = refused ? { wait: true as const } : taken.route ?? (report.asks && { wait: true as const })
    if (cur.agentRun?.call) {
      // a call answers under the message that called; the task stays where it was, unless the work is to be redone, or a person has agreed on their own step
      const named = route && 'step' in route ? this.stepNamed(cur.flowId, route.step) : undefined
      const redo = named ? this.callPart(cur, String(this.store.orgOf('tasks', cur.id) ?? ''), agent).redo : undefined, back = redo && named === redo.id ? redo : undefined
      const go = this.goPart(cur), entry = (doc.entries as RunDoc['entries']).at(-1), took = new Set(entry?.took ?? []), since = Number(entry?.at) || 0
      const { comment, also = [] } = cur.agentRun.call, asked = (cur.comments ?? []).filter(c => took.has(c.id) && (c.id === comment || also.includes(c.id)))
      // the step's id as it was given: «done» by name is the acceptance the task may stand on
      const agreed = !back && go && !go.only && route && 'step' in route && (route.step === go.id || named === go.id) && asked.length && asked.every(byHand)
        && !cur.comments?.some(c => isPerson(c.by) && c.at > since && !took.has(c.id)) ? go : undefined   // «стой» written meanwhile holds it
      const told = go && !back && !agreed ? unsaid(said, go) : said
      // not a question, and the answer does not name the button: the person is told of it whatever the agent wrote
      const hint = go && !route && asked.length && !asked.some(c => c.text.includes('?')) && !told.includes(go.button)
      const still = !back && !agreed && (route && !('wait' in route) || told !== said || hint) ? stays(this.nodeOf(cur)?.data.title ?? tr('shared.flow_edit.done'), go) : ''
      this.comment(cur.id, agent, [still, told].filter(Boolean).join('\n\n') || (report.files.length ? '' : tr('server.runner.there_is_no_answer_look')), cur.agentRun.call.comment, report.files, report.asks)
      close({ status: 'ok', summary: told.slice(0, 2000) })
      this.endCall(cur, usage, rec('events.runner.answered_in_the_thread_in', { agent, minutes: fmtMin(minutes), price }), agent)
      if (back) this.moveTask(cur.id, back.id, rec('events.runner.sent_back_for_rework_step', { backTitle: back.title }), agent)
      if (agreed) this.moveTask(cur.id, agreed.id, rec('events.runner.in_words', { button: isNamed('shared.runner.accept', agreed.button), asked: asked.map(c => c.text.replace(/\s+/g, ' ').trim()).join(' / ').slice(0, 200) }), asked.at(-1)!.by)
      return
    }
    if (w.moved) {
      // the work so far was in the wrong code: the step (or the one the agent named) starts again in the right one
      if (said || report.files.length) this.comment(cur.id, agent, said, reply, report.files)
      close({ status: 'ok', summary: said.slice(0, 2000) })
      const to = route && 'step' in route ? this.stepNamed(cur.flowId, route.step) : undefined
      this.patchTask(cur.id, { ...usage, agentRun: undefined })
      if (to && to !== stepId) this.moveTask(cur.id, to, rec('events.runner.the_task_went_to_the', { dataTitle: (this.store.get('flows', cur.flowId) as Flow).nodes.find(n => n.id === to)?.data.title ?? rec('events.flow.done') }), agent)
      else this.evaluate(cur.id, 0, { why: rec('events.runner.the_tasks_code_is_different') })
      return
    }
    // the cycle as it is now: a person may have changed it meanwhile
    const flow = this.store.get('flows', cur.flowId) as Flow, node = flow.nodes.find(n => n.id === stepId) ?? { id: stepId, data: { kind: 'step', title: String(doc.step) } }
    const steps = orderedSteps(flow as unknown as Scheme).filter(n => n.data.kind !== 'trigger')
    // the reply's last line may send the task elsewhere; its own step, or one the cycle does not have, waits for a person
    const ask = this.asksIn(cur), to = route && 'step' in route ? this.stepNamed(cur.flowId, route.step) : undefined
    const sent = to && to === ask?.id ? stepId : to   // sent to «На мне» by its name: it asks
    // a step cut or deleted meanwhile leads nowhere, and that is not the end: finished there or to be looked at, the task waits for a person
    const gone = (!route || 'look' in route) && !flow.nodes.some(n => n.id === stepId)
    const next = gone ? stepId : this.afterStep(flow, stepId, cur), look = lookAfter(flow, stepId)
    // the reply to SHOW with no route of its own still goes where the bare one went
    const seen = !route && cur.agentRun?.note && cur.agentRun.seen && flow.nodes.some(n => n.id === cur.agentRun?.seen?.to) ? cur.agentRun.seen : undefined
    const see = route && 'look' in route && look ? route.look : seen?.look
    let moveTo = seen ? seen.to : !route ? next : 'look' in route ? look?.id ?? next : sent ?? stepId
    // a hand-off to «Посмотреть» shows the change: with neither a picture, nor a video, nor «Показать нечего», the agent is
    // sent back to it once, in its session
    if (moveTo !== stepId && isLook(flow, moveTo) && !cur.agentRun?.note && !report.files.some(f => /^(image|video)\//.test(f.type ?? '')) && !NOTHING_SAID.test(taken.text)) {
      if (said || report.files.length) this.comment(cur.id, agent, said, reply, report.files, report.asks)
      close({ status: 'ok', waiting: true, summary: said.slice(0, 2000) })
      this.patchTask(cur.id, { ...usage, agentRun: undefined, state: 'waiting' }, rec('events.runner.handed_over_to_without_a', { agent, dataTitle: flow.nodes.find(n => n.id === moveTo)?.data.title }), agent)
      queueMicrotask(() => this.safely(cur.id, { answered: true, why: rec('events.runner.handed_over_without_a_picture'), note: SHOW(), seen: { to: moveTo, look: see } }))
      return
    }
    // waiting with nothing said would leave the person nothing to answer
    const posted = said || (moveTo === stepId && !gone ? tr('server.runner.i_am_waiting_for_an') : '')
    // the executor for the steps after this one; a task that is over or waits for an answer is given to nobody
    const choice = named && moveTo !== stepId && moveTo !== 'done' && flow.nodes.find(n => n.id === moveTo)?.data.kind !== 'end' ? this.chosen(cur, orgId, agent, named) : undefined
    if (posted || report.files.length) this.comment(cur.id, agent, posted, reply, report.files, report.asks)
    // a person's message it has not read at work: it came at the very end, or the engine takes none. The task stays, and
    // the same session answers it before it goes anywhere
    const latest = this.store.get('tasks', cur.id) as Task | undefined
    if (!gone && latest && this.unread(latest, (doc.entries as RunDoc['entries']).at(-1)).length) {
      close({ status: 'ok', waiting: true, summary: said.slice(0, 2000) })
      this.patchTask(cur.id, { ...usage, agentRun: undefined, state: 'waiting' }, rec('events.runner.will_answer_the_message_written', { agent }), agent)
      queueMicrotask(() => this.safely(cur.id, { answered: true, why: rec('events.runner.someone_wrote_in_the_thread') }))
      return
    }
    if (moveTo === stepId) {
      close({ status: 'ok', waiting: true, summary: said.slice(0, 2000) })
      this.patchTask(cur.id, { ...usage, agentRun: undefined, state: 'waiting', ...handTo(cur, this.personFor(cur, ask ?? node)), ...this.onAsks(cur, stepId, true) }, gone ? GONE : route && 'step' in route && !sent ? rec('events.runner.named_the_step_the_cycle', { agent, step: route.step }) : rec('events.runner.waits_for_an_answer_in', { agent }), agent)
      return
    }
    const backwards = steps.findIndex(s => s.id === moveTo) >= 0 && steps.findIndex(s => s.id === moveTo) < steps.findIndex(s => s.id === stepId)
    // returned work passes the step that chose its executor again, the choice may have been the mistake; unless who returns it has just chosen
    const again = backwards && !choice?.set && !chosenByPerson(cur) ? this.choseBefore(flow, steps, moveTo, cur.chosenAt) : undefined, returnTo = again && moveTo
    if (again) moveTo = again
    const where = moveTo === 'done' ? rec('events.flow.done') : flow.nodes.find(n => n.id === moveTo)?.data.title ?? moveTo
    if (backwards && this.returnsInARow(cur, stepId, orgId) >= RETURN_LIMIT) {
      // the same step sending the task back again and again with no person in between is a loop: the person decides
      close({ status: 'ok', waiting: true, summary: said.slice(0, 2000) })
      this.patchTask(cur.id, { ...usage, agentRun: undefined, state: 'waiting', ...handTo(cur, this.personFor(cur, ask ?? node)), ...this.onAsks(cur, stepId, true) },
        rec('events.runner.the_task_goes_in_circles', { agent, RETURNLIMIT: RETURN_LIMIT + 1, where }), agent)
      return
    }
    close({ stepTime: finished, status: backwards ? 'returned' : 'ok', summary: said.slice(0, 2000) })
    if (choice) this.patchTask(cur.id, choice.set ?? choice.clear ?? {}, choice.set ? choice.log : rec('events.runner.no_assignee_chosen', { no: choice.no }), agent)
    this.patchTask(cur.id, { ...usage, look: see, returnTo, ...(choice && !again ? { chosenAt: stepId } : {}) }, rec('events.runner.finished_in', { agent, minutes: fmtMin(minutes), price }), agent)
    this.moveTask(cur.id, moveTo, rec('events.runner.the_task_went_to_the_2', { where, see: see ? `: ${see}` : '' }), agent)
  }

  /** The project's last tasks, to tell which code a new one is about. */
  private earlier(project: Doc & { name?: string; key?: string }, t: Task): string[] {
    return (this.store.find('tasks', 'projectId', project.id, String(project.orgId)) as Task[])
      .filter(x => x.id !== t.id && !x.sample).sort((a, b) => b.key - a.key).slice(0, 5).map(x => `${taskId(project, x)} ${quoted(x.title.slice(0, 80))}${x.repo ? ` (${x.repo})` : ''}`)
  }

  /**
   * The code a task starts in: its own; what its agent took a checkout of by itself; its parent's; else the one most of
   * the board's last tasks are about, which the agent may put right before its first edit (`correctRepo`).
   */
  private async codeOf(project: Project, t: Task): Promise<string | undefined> {
    if (t.repo) return t.repo
    const take = (repo: string) => {
      const named = (this.store.get('tasks', t.id) as Task | undefined)?.repo   // a person chose one meanwhile
      if (!named) this.patchTask(t.id, { repo })
      return t.repo = named ?? repo
    }
    const refused = async (repo: string) => { for (const not of t.repoNot ?? []) if (await sameRepo(repo, not)) return true; return false }
    const own = checkoutIn(await this.scratch(project, t)), from = own && await sourceOf(own).catch(() => undefined)
    if (own) return from && !othersRepo(this.store, from, project.orgId) && (await checkRepo(from, this.opts.dataDir, !this.opts.maxRuns)).git ? take(from) : undefined
    const up: string[] = [], seen = new Set([t.id])
    for (let id = t.parentId; id && !seen.has(id);) {
      seen.add(id)
      const p = this.store.orgOf('tasks', id) === project.orgId ? this.store.get('tasks', id) as Task | undefined : undefined
      if (p?.repo) { up.push(p.repo); break }
      id = p?.parentId
    }
    for (const repo of [...up, ...usedRepos(this.store, project.orgId, project.id, 10).map(u => u.repo)])
      if ((REMOTE.test(repo) || existsSync(repo)) && !await refused(repo)) return take(repo)
    return undefined
  }

  /**
   * The agent named other code. By itself it may do so once, before its first edit, in code taken by default; a task that
   * came from outside only to code the organization already works on, since its text is a stranger's. Any later change
   * needs a person's message in the thread. `no`: why that one cannot be taken, for the person to read.
   * `cwd`: the step's folder; none for an answer in the thread, which changes the code only on a person's word.
   * `on`: the machine the agent worked on; it reads an address this server cannot (`Runtimes.readRepo`).
   */
  private async correctRepo(taskId: string, orgId: string, by: string, named?: string, cwd?: string, on?: string): Promise<{ take: () => void } | { no: string } | undefined> {
    const t = this.store.get('tasks', taskId) as Task | undefined
    if (!named || !t) return undefined
    const repo = tidyRepo(named), cur = t.repo
    if (cur && await sameRepo(repo, cur)) return undefined
    const asked = t.comments?.findLast(c => isPerson(c.by)), before = t.log?.findLast(l => l.text.startsWith(CODE_IS))
    const heard = !!asked && !(before && before.at > asked.at)   // one message, one change
    if (!heard) {
      // the agent has done nothing yet, so the task does not go on without the person
      if (!cwd || t.repoBy || !await untouched(checkoutIn(cwd))) return { no: tr('server.runner.only_a_person_changes_the', { repo }) }
      const org = usedRepos(this.store, orgId), known = async () => { for (const u of org) if (await sameRepo(u.repo, repo)) return true; return false }
      if (OUTSIDE.has(t.source?.channel ?? '') && !await known()) return { no: tr('server.runner.the_task_came_from_outside', { repo }) }
    }
    if (othersRepo(this.store, repo, orgId)) return { no: tr('server.runner.cannot_take_the_repository_another', { repo }) }
    const seen = await checkRepo(repo, this.opts.dataDir, !this.opts.maxRuns)
    if (seen.kind === 'remote' && !seen.ok) {
      const no = on ? await this.opts.runtimes.readRepo(on, repo).then(() => '', e => (e as Error).message) : tr('server.runner.give_the_server_access_to', { note: seen.note })
      if (no) return { no: tr('server.runner.cannot_take_the_repository_and', { repo, no }) }
    } else if (!seen.ok || !seen.git) return { no: tr('server.runner.cannot_take_the_repository', { repo, note: seen.note }) }
    return { take: () => this.patchTask(taskId, { repo, repoBy: by, repoNot: notThese(t.repoNot, heard ? cur : undefined, repo) }, `${CODE_IS}${repo}`, by) }
  }

  /** The folder of a task without code. A checkout of what a person refused stays as it is, and the search starts in an empty one. */
  private async scratch(project: Project, t: Task): Promise<string> {
    const root = join(this.opts.dataDir, 'workspaces', project.id)
    const refused = async (dir: string) => {
      const own = checkoutIn(dir), from = own && t.repoNot?.length ? await sourceOf(own).catch(() => undefined) : undefined
      for (const not of from ? t.repoNot! : []) if (await sameRepo(from!, not)) return true
      return false
    }
    let dir = join(root, String(t.key))
    for (let n = 2; await refused(dir); n++) dir = join(root, `${t.key}-${n}`)
    return dir
  }

  /** Where the agent works: the task's own worktree of its repository, or a scratch folder when it has none. `bare`: it has no files to work on. `on`: the machine it will work on. */
  private async workspace(project: Project, t: Task, agent: Agent, tid: string, bare = false, on?: string): Promise<string> {
    const data = this.opts.dataDir
    await this.clearing.get(t.id)
    const repo = bare ? undefined : await this.codeOf(project, t), scratch = await this.scratch(project, t)
    if (!repo) { mkdirSync(scratch, { recursive: true }); return scratch }
    // the agent made itself a checkout there before the task had its code: the work and the engine's session (kept per
    // folder) stay where they are, unless the code has turned out to be another one
    const elsewhere = async (checkout: string) => { const from = await sourceOf(checkout).catch(() => undefined); return !!from && !await sameRepo(from, repo) }
    const mark = createHash('sha256').update(repo).digest('hex').slice(0, 8)
    const own = checkoutIn(scratch)
    if (own && !await elsewhere(own)) return scratch
    let base: string
    let from = 'HEAD'
    if (REMOTE.test(repo)) {
      base = join(data, 'repos', project.id)   // the one clone a project had before its tasks could differ
      if (!existsSync(join(base, '.git')) || !await sameRepo(base, repo)) base += `-${mark}`
      // two tasks of one address share the clone: the second waits for the first to make it
      // a server for many organizations holds the address to the public IP it finds now (server/outward.ts)
      const clone = (this.clones.get(base) ?? Promise.resolve()).catch(() => undefined).then(async () => this.opts.maxRuns ? [] : await pinGit(repo))
        .then(pin => existsSync(join(base, '.git')) ? git(['-C', base, ...pin, 'fetch', '--quiet', '--all'], 120_000) : git([...pin, 'clone', '--quiet', '--', repo, base], 300_000))
        // private, or not for this server to open: the machine that will work on it reads it
        .catch(e => { if (!on) throw e; return this.opts.runtimes.readRepo(on, repo, base).catch(e => { throw new Error(rec('events.runner.cannot_take_the_repository_and', { repo, eMessage: cause((e as Error).message) })) }) })
        .catch(async e => {   // the task has its copy already: a step on a machine without access goes on in it
          for (const d of [join(data, 'worktrees', t.id), join(data, 'worktrees', `${t.id}-${mark}`)]) if (existsSync(join(d, '.git')) && !await elsewhere(d)) return this.log(`${tid}: ${repo} not refreshed: ${(e as Error).message}`)
          throw e
        })
      this.clones.set(base, clone)
      await clone
      from = 'origin/HEAD'   // a clone's own branch stays where it was cloned; the fetch moves only origin's
    } else {
      base = isAbsolute(repo) ? repo : resolve(repo)
      if (!existsSync(base) || !statSync(base).isDirectory()) throw new Error(rec('events.runner.the_tasks_repository_was_not', { repo }))
      const refused = repoRefusal(base, data)
      if (refused) throw new Error(refused)
    }
    const isGit = existsSync(join(base, '.git'))
    if (!isGit || agent.isolation === 'none') return base
    let dir = join(data, 'worktrees', t.id)
    const moved = existsSync(dir) && await elsewhere(dir)
    if (moved) dir += `-${mark}`
    if (!existsSync(dir)) {
      if (!REMOTE.test(repo)) this.copyBases([base])
      // a task keeps the branch it began on: its number changes with the project's key or name
      const began = t.log?.findLast(l => l.text.startsWith(BRANCH_IS))?.text.slice(BRANCH_IS.length)
      const has = (b: string) => git(['-C', base, 'for-each-ref', `refs/heads/${b}`], 30_000).then(out => !!out.trim())   // itself, or a folder of that name
      let branch = began ?? `sdlc/${tid.toLowerCase()}`
      // not a branch of this task: another board's task with the same number works on this repository too
      if ((!began || moved) && await has(branch)) branch += `-${t.id}`
      const old = await has(branch)
      if (this.stopped) throw new Error('the server is stopping')   // the next one makes it
      const made = git(['-C', base, 'worktree', 'add', '--quiet', ...(old ? [dir, branch] : ['-b', branch, dir, from])], 120_000).then(() => this.patchTask(t.id, {}, `${BRANCH_IS}${branch}`))
      this.copying.add(made)
      await made.finally(() => this.copying.delete(made))
    }
    // Codex's sandbox opens folders, not files: the branch gets one of its own, or the other tasks' would be open with it
    if (agent.engine === 'codex' && !['read-only', 'bypass'].includes(agent.permissions ?? '')) {
      const now = (await git(['-C', dir, 'branch', '--show-current'], 30_000)).trim()
      if (/^sdlc\/[^/]+$/.test(now)) {
        await git(['-C', dir, 'branch', '-m', now, `${now}/work`], 30_000)
        this.patchTask(t.id, {}, `${BRANCH_IS}${now}/work`)
      }
    }
    return dir
  }

  /** How to start a connector, its `secret:NAME` values filled in: for a run and for «Проверить» alike. */
  /** `keys`: values to try before they are saved. */
  launchOf(c: Connector, keys?: Record<string, string>): McpLaunch {
    const fill = (rec?: Record<string, string>) => Object.fromEntries(Object.entries(rec ?? {}).map(([k, v]) => [k, this.fillSecret(c.orgId, v, keys)]))
    return c.transport === 'http' ? { type: 'http', url: c.url ?? '', headers: fill(c.headers) } : { type: 'stdio', command: c.command ?? '', args: c.args ?? [], env: fill(c.env) }
  }

  fillSecret(orgId: string, v: string, keys?: Record<string, string>): string {
    const m = KEYED.exec(v)
    if (!m) return v
    const key = keys?.[m[2]] ?? this.secrets.valueOf(orgId, m[2])
    return key ? (m[1] ?? '') + key : ''
  }

  /**
   * The engine's environment: a short list taken from the server's own (what a shell and the CLIs need, the engines'
   * own provider settings), the agent's git identity, and the secrets this agent was granted. Nothing else of the
   * server's env reaches the agent (runtime audit, finding 4). SDLC_PASS_ENV adds name prefixes (tests: FAKE_).
   */
  private agentEnv(agent: Agent, orgId: string, away = false, keyless = false): Record<string, string> {
    const env = away ? {} as Record<string, string> : passEnv()   // another machine has its own
    const who = agent.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'agent'
    Object.assign(env, { GIT_AUTHOR_NAME: who, GIT_COMMITTER_NAME: who, GIT_AUTHOR_EMAIL: `${who.toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'agent'}@agents.sdlc`,
      GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' })
    env.GIT_COMMITTER_EMAIL = env.GIT_AUTHOR_EMAIL
    return keyless ? env : Object.assign(env, this.granted(agent, orgId))
  }
  /** The secrets a person granted this agent, by name: they go where it works, another machine of its organization too. */
  private granted(agent: Agent, orgId: string): Record<string, string> {
    return Object.fromEntries((this.store.list('secrets', [orgId]) as Array<Doc & { name: string }>).flatMap(s => {
      const v = agent.secrets?.includes(s.id) && /^[A-Z_][A-Z0-9_]*$/.test(s.name) ? this.secrets.reveal(s.id, orgId) : undefined
      return v === undefined ? [] : [[s.name, v]]
    }))
  }
  /** The fields of a connector that hold a secret. */
  private keysOf(c: Connector) { return Object.entries((c.transport === 'http' ? c.headers : c.env) ?? {}).filter(([, v]) => KEYED.test(v)) }
  /** Every secret value a run is given: its journal hides them. */
  private valuesOf(agent: Agent, orgId: string, connectors: Connector[], keyless = false): string[] {
    return [...new Set([...(keyless ? [] : Object.values(this.granted(agent, orgId))), ...connectors.flatMap(c => this.keysOf(c).map(([, v]) => this.secrets.valueOf(orgId, KEYED.exec(v)![2]) ?? ''))])].filter(Boolean)
  }
  private sealed(secrets: string[]) { return secrets.length ? { secrets: this.secrets.seal(JSON.stringify(secrets)) } : {} }
  /** What of the agent's secrets cannot go to this machine, and why, in words for the agent and the person. */
  private withheldFrom(agent: Agent, orgId: string, r: Runtime, allowed: Connector[]): { connectors: Connector[]; keyless: boolean; withheld: string } {
    const why = this.opts.runtimes.keyless(r), keyed = allowed.filter(c => this.keysOf(c).length)
    const out = why ? keyed : agent.engine === 'antigravity' ? keyed : agent.engine === 'codex' ? keyed.filter(c => c.transport !== 'http' && this.keysOf(c).some(([k]) => !/^[A-Za-z_]\w*$/.test(k))) : []
    const names = [...(why ? Object.keys(this.granted(agent, orgId)) : []), ...out.map(c => c.name)]
    const reason = why === 'old' ? rec('events.runner.the_runtimes_program_is_old')
      : why === 'open' ? rec('events.runner.the_connection_to_the_runtime')
      : agent.engine === 'antigravity' ? rec('events.runner.antigravity_takes_a_connectors_key') : rec('events.runner.the_name_of_the_connectors')
    return { connectors: allowed.filter(c => !out.includes(c)), keyless: !!why, withheld: names.length ? `${names.join(', ')}. ${reason}` : '' }
  }

  /** The same with its account and its folder. */
  private engineEnv(agent: Agent, orgId: string, account: Sub | undefined, runDir: string, away = false, keyless = false): Record<string, string> {
    const env: Record<string, string> = { ...this.agentEnv(agent, orgId, away, keyless), ...(account ? this.accountEnv(account, orgId) : {}), SDLC_RUN_DIR: runDir }
    if (!away && agent.engine === 'antigravity' && !account) env.HOME = this.opts.runtimes.agyHome(orgId)
    if (account?.kind === 'plan') for (const k of agent.engine === 'codex' ? ['OPENAI_API_KEY', 'CODEX_API_KEY'] : ['ANTHROPIC_API_KEY']) delete env[k]   // a plan's own login, not a key the server happens to have
    if (away) { delete env.CLAUDE_CONFIG_DIR; delete env.CODEX_HOME; delete env.HOME }   // folders of this server: the cloud gets a token instead (`Usage.lend`)
    return env
  }
  /** `away`: the engine on another machine, which takes the connectors' keys by its environment (`veiled`). */
  private mcpOf(token: string, connectors: Connector[], url = this.opts.apiUrl, away?: EngineRun['engine']): { mcp: Record<string, McpLaunch>; env: Record<string, string> } {
    const keys: Record<string, string[]> = {}
    const all = new Map<string, McpLaunch>([['sdlc', { type: 'http', url: `${url}/api/mcp`, headers: { Authorization: `Bearer ${token}` } }]])
    for (const c of connectors) {
      const name = c.name.replace(/[^a-zA-Z0-9_-]/g, '_')   // «Почта» and «Диск1» are the same to an engine
      let free = name
      for (let i = 2; all.has(free); i++) free = `${name}_${i}`
      all.set(free, this.launchOf(c)); keys[free] = this.keysOf(c).map(([k]) => k)
    }
    const mcp = Object.fromEntries(all)
    return away ? veiled(away, mcp, keys) : { mcp, env: {} }
  }
  private box(account: Sub | undefined, runDir: string, orgId: string) { return { dataDir: this.opts.dataDir, runDir, appDir: APP_DIR, configDir: account ? configDirOf(account) : undefined, orgId } }

  /** Stops the run working on a task, if any. */
  cancel(taskId: string, why: string) {
    const act = this.active.get(taskId)
    this.queue = this.queue.filter(x => x !== taskId)
    if (!act) return
    this.active.delete(taskId)
    this.log(`cancel ${taskId}: ${why}`)
    // until its process exits, the run keeps its slot and the task waits to run again
    // a hop after the exit: the run writes its own end first, and a new start reads it
    const gone = act.running.done.catch(() => undefined).then(() => new Promise(r => setImmediate(r))).then(() => { if (this.ending.get(taskId) === gone) { this.ending.delete(taskId); this.assigned.delete(taskId) } this.pump() })
    this.ending.set(taskId, gone)
    act.running.stop()
  }

  // --- the agent's side (the sdlc MCP server calls these with its run token) ---

  byToken(token: string): { taskId: string; runId: string; orgId: string; call: string; advises?: boolean; lang?: string } | undefined {
    const row = this.store.db.prepare(`SELECT task_id, run_id, org_id FROM run_tokens WHERE token = ? AND expires_at > ?`).get(hashToken(token), Date.now()) as { task_id: string; run_id: string; org_id: string } | undefined
    const t = row && this.store.get('tasks', row.task_id) as Task | undefined, called = t?.agentRun?.call?.agent
    return row && { taskId: row.task_id, runId: row.run_id, orgId: row.org_id, call: hashToken(token).slice(0, 16), advises: !!called && !!this.callPart(t!, row.org_id, called).judge, lang: t && this.speech(t) }
  }

  /** A composed message as the engine gets it: each file named with its path, the pictures numbered and sent along (`most`; 0: it opens them itself). */
  private illustrate(text: string, orgId: string, dir: string, most = MAX_SENT): { text: string; images: Picture[] } {
    const ids = [...new Set([...text.matchAll(MARK)].map(m => m[1]))], sent = new Map<string, Picture[]>()
    let count = 0, bytes = 0
    for (const id of ids.toReversed()) {   // the latest go when not all fit
      const f = this.opts.files.get(id, orgId), own = f ? this.opts.files.pictures(f) : [], size = own.reduce((m, p) => m + p.data.length, 0)
      if (!own.length || count + own.length > most || bytes + size > MAX_SENT_BYTES) continue
      sent.set(id, own); count += own.length; bytes += size
    }
    const images = ids.flatMap(id => sent.get(id) ?? [])
    return { images, text: text.replace(MARK, (_m, id: string) => {
      const f = this.opts.files.get(id, orgId)
      if (!f) return tr('prompts.runner.file_deleted')
      const own = sent.get(id), n = own ? images.indexOf(own[0]) + 1 : 0, film = f.type?.startsWith('video/') || !!f.frames
      const see = !most ? '' : !own ? film ? tr('prompts.runner.no_frames') : '' : f.frames ? tr('prompts.runner.you_see_only_frames_pictures', { n, n2: n + own.length - 1, seconds: !!(f.seconds), seconds2: (f.seconds) ? f.seconds.toFixed(1) : '' }) : tr('prompts.runner.picture', { n })
      return tr('prompts.runner.file', { fName: f.name, size: sizeText(f.size), dir: join(dir, this.opts.files.copyName(f)), see: see ? `; ${see}` : '' })
    }) }
  }

  /**
   * `[[файл: путь]]` lines of a reply: a file of the work folder or the run's folder goes to the thread with it. The path
   * is the agent's word, so it is followed to the real file first: a link out of these folders is refused.
   */
  private async takeFiles(text: string, roots: string[], orgId: string, by: string, back = '' /* where the files of another machine were put, under its own paths */): Promise<{ text: string; files: Attached[]; asks?: Ask[] }> {
    const { text: asked, asks } = takeAsks(text), { text: rest, paths } = takeFileLines(asked), files: Attached[] = [], not: string[] = [], ids = new Map<string, string>(), seen = new Map<string, string>()   // a file named twice, under the text and under a question, is attached once
    const within = roots.flatMap(r => { try { if (back) mkdirSync(back + r, { recursive: true }); return [realpathSync(back + r)] } catch { return [] } })
    // a picture named only by an answer, «Слева (b-left.png)»: from the run's folder, else the work folder
    const named = new Set(paths.map(baseName))
    for (const f of new Set(asks.flatMap(a => a.options.flatMap(o => o.file ?? [])))) if (!named.has(baseName(f))) paths.push([roots.at(-1)!, roots[0]].map(r => resolve(r, f)).find(p => existsSync(back + p)) ?? f)
    for (const path of paths) {
      try {
        const file = realpathSync(back + resolve(roots[0], path)), had = seen.get(file)
        if (had) { ids.set(baseName(path), had); continue }
        if (files.length >= MAX_EACH) throw new HttpError(400, tr('server.runner.no_more_than_allowed', { MAXEACH: MAX_EACH }))
        const st = statSync(file)
        if (!within.some(r => file.startsWith(r + '/')) || file === join(within.at(-1)!, 'mcp.json') || file === join(within.at(-1)!, '.agents', 'mcp_config.json')) throw new HttpError(403, tr('server.runner.it_is_not_in_the'))
        if (!st.isFile()) throw new HttpError(400, tr('server.runner.it_is_not_a_file'))
        this.opts.files.room(orgId, st.size)
        files.push(await this.opts.files.add(orgId, by, basename(path), createReadStream(file)))
        ids.set(baseName(path), files.at(-1)!.id); seen.set(file, files.at(-1)!.id)
      } catch (e) { not.push(tr('server.runner.the_file_is_not_attached', { path, e: e instanceof HttpError ? e.message : tr('server.runner.it_does_not_exist') })) }
    }
    return { text: [rest, ...not].filter(Boolean).join('\n\n'), files, ...(asks.length ? { asks: askFiles(asks, ids) } : {}) }
  }

  private comment(taskId: string, by: string, text: string, replyTo?: string, files: Attached[] = [], ask?: Ask[]) {
    const t = this.store.get('tasks', taskId) as Task | undefined
    if (!t) return
    // an answer to a message in a thread goes to that thread, whatever woke the agent: a call or a step's answer
    const thread = replyTo ? t.comments?.find(c => c.id === replyTo)?.thread : undefined
    const orgId = this.store.orgOf('tasks', taskId) ?? ''
    const to = this.mentioned(orgId, text.slice(0, 8000)).find(isPerson)   // «@Имя Фамилия» in a reply: the person it is for
    const c = { id: randomUUID().slice(0, 8), at: Date.now(), by, ...(to ? { to } : {}), text: text.slice(0, 8000), ...(replyTo ? { replyTo } : {}), ...(thread ? { thread } : {}), ...(files.length ? { files } : {}), ...(ask ? { ask } : {}) }
    this.store.patch('tasks', taskId, { comments: [...(t.comments ?? []), c], updatedAt: Date.now() }, 'agent')
  }

  /** A step by its id or title, as an agent names it in its reply; «done» is the end, or the person's acceptance before it: no agent goes past that one. */
  private stepNamed(flowId: string, name: string): string | undefined {
    const flow = this.store.get('flows', flowId) as Flow | undefined
    const end = [...inAll('shared.flow_edit.done'), 'done'].some(x => x.toLowerCase() === name.toLowerCase())
    const step = end ? undefined : flow?.nodes.find(n => n.data.kind !== 'trigger' && (n.id === name || n.data.title.toLowerCase() === name.toLowerCase()))
    if (step ? step.data.kind !== 'end' : !end) return step?.id
    return (flow && acceptance(flow as unknown as Scheme)?.id) ?? step?.id ?? 'done'
  }

  // --- writes ---

  private patchTask(id: string, changes: Record<string, unknown>, logText?: string, by?: string) {
    const t = this.store.get('tasks', id) as Task | undefined
    if (!t) return
    const patch: Record<string, unknown> = { ...changes }
    if (logText) patch.log = [...(t.log ?? []), { at: Date.now(), text: logText, ...(by ? { by } : {}) }].slice(-200)
    if (Object.keys(patch).length) this.store.patch('tasks', id, { ...patch, updatedAt: Date.now() }, 'runner')
  }

  private moveTask(id: string, stepId: string, logText: string, by?: string) {
    const t = this.store.get('tasks', id) as Task | undefined
    if (!t) return
    const orgId = this.store.orgOf('tasks', id)!
    logText += stayNote(t, Date.now())
    const doc = { ...t, stepTime: undefined, stepId, state: 'queued', agentRun: undefined, updatedAt: Date.now(), log: [...(t.log ?? []), { at: Date.now(), text: logText, ...(by ? { by } : {}) }].slice(-200) }
    delete (doc as Record<string, unknown>).agentRun
    this.store.put('tasks', doc, orgId, 'runner', true)
  }

  private failTask(t: Task, why: string, line = why) {
    this.patchTask(t.id, { agentRun: undefined, state: 'failed', error: why }, line)
  }

  private finishRunDoc(runId: string, changes: Record<string, unknown>) {
    if (this.store.get('runs', runId)) this.store.patch('runs', runId, { ...changes, endedAt: Date.now() }, 'runner')
  }

  /** A parent marked to close itself finishes when all its children have. */
  private closeParents(t: Task) {
    if (!t.parentId) return
    const parent = this.store.get('tasks', t.parentId) as Task | undefined
    if (!parent?.autoClose || parent.stepId === 'done') return
    const kids = this.store.find('tasks', 'parentId', parent.id, this.store.orgOf('tasks', parent.id)) as Task[]   // org-scoped: another org's task cannot pose as a child
    if (kids.every(k => k.stepId === 'done')) this.moveTask(parent.id, 'done', rec('events.runner.all_subtasks_are_finished'))
  }
}

/** Written by a person themselves, not by a client in their name. */
const byHand = (c: { by: string; via?: string }) => isPerson(c.by) && !c.via

/** What a note of the queue ends with. */
const TASK_WAITS = /, (?:задача ждёт|the task waits).*$/   // i18n: events.runner.*, in the languages of prompts
const BRANCH_IS = rec('events.runner.branch_is', { branch: '' }), COPY_STAYS = rec('events.runner.copy_stays', { why: '' })
/** What a run in flight takes a place of. */
interface Held { flowId: string; poolId?: string; subId?: string; runtimeId?: string }
/** Pictures one message to an engine carries: the Anthropic API has stricter limits past 20, and 32 MB for a request. */
const MAX_SENT = 20, MAX_SENT_BYTES = 12_000_000
/** What a task asks for, as its agent reads it. */
const textOf = (tid: string, t: Task) => tr('prompts.runner.task', { tid, tTitle: t.title, description: t.description?.trim() || tr('prompts.runner.no_description_is_given'), files: marks(t.files) })
/** Where a text's files stand until the whole message is composed (`illustrate`). */
const marks = (files?: Attached[]) => (files ?? []).map(f => `\n\0${f.id}\0`).join('')
// eslint-disable-next-line no-control-regex
const MARK = /\0([0-9a-f]{24})\0/g
/** Inputs whose words may be a stranger's. */
const OUTSIDE = new Set(['github', 'webhook', 'alert', 'telegram'])
/** Messages as an agent reads them. A person is named the way everyone sees them, and said to be one: the agent knows whose word it reads. */
const linesOf = (people: Person[], cs: NonNullable<Task['comments']>) => cs.map(c => `${isPerson(c.by) ? tr('prompts.runner.person', { people: refName(people, c.by) }) : c.by}: ${c.text}${marks(c.files)}`).join('\n\n')
const lastAt = (r: RunDoc) => Math.max(Number(r.endedAt) || 0, ...r.entries.map(e => Number(e.at) || 0))
// A later Claude run must preserve the fractions of a cent already counted for Codex.
const round = (n: number, d = 9) => Math.round(n * 10 ** d) / 10 ** d
const fmtMin = (m: number) => m < 1 ? rec('events.runner.s', { round: Math.round(m * 60) }) : rec('events.runner.min', { round: Math.round(m) })

function git(args: string[], timeout: number): Promise<string> {
  // hooks off: a hook in the project's repository is not ours to run (an agent's or anyone's)
  return new Promise((resolve, reject) => execFile('git', ['-c', 'core.hooksPath=/dev/null', ...args], { timeout }, (e, out, err) => e ? reject(new Error(String(err || e.message).trim().slice(0, 500))) : resolve(out)))
}

/** Nothing was done in this checkout yet: no edits, and no commit that only its own branch has. */
async function untouched(checkout?: string): Promise<boolean> {
  if (!checkout) return true
  const out = (args: string[]) => new Promise<string>((ok, no) => execFile('git', ['-C', checkout, '-c', 'core.hooksPath=/dev/null', ...args], { timeout: 30_000 }, (e, o) => e ? no(e) : ok(o.trim())))
  try {
    if (await out(['status', '--porcelain'])) return false
    const branch = await out(['branch', '--show-current'])
    return !await out(['rev-list', '-n1', 'HEAD', '--not', ...(branch ? [`--exclude=${branch}`] : []), '--branches', '--remotes'])
  } catch { return false }
}

/** A pid from before a restart is still one of our runs (its env names a run folder), not a program that got the number since. */
function ours(pid: number): boolean {
  if (pid === process.pid) return false
  try { return readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').some(e => e.startsWith('SDLC_RUN_DIR=')) } catch { return false }
}
