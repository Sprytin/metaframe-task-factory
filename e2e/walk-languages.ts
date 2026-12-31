/**
 * The main screens in every language of `locales/languages.json`, side by side: sign-in, board, task, settings, subscriptions,
 * runtimes, agents, the language itself. Says what text is cut off, or is not of the page's language. The fake engine: costs nothing.
 * Run: node e2e/walk-languages.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 6291, BASE = `http://localhost:${WEB}`
const read = (path: string) => JSON.parse(readFileSync(join(root, 'locales', path), 'utf8'))
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '6292', SDLC_OPEN_SIGNUP: '1', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), SDLC_PASS_ENV: 'FAKE_', FAKE_SAY: JSON.stringify({ '': 'Fine' }) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })

// what people wrote themselves stays as they wrote it, so here all of it is Latin and says nothing of the page's language
const inOne = async (code: string) => {
  const ui = { ...read('en/ui.json'), ...read('en/shared.json'), ...read(`${code}/ui.json`), ...read(`${code}/shared.json`) } as Record<string, string>
  const ctx = await browser.newContext({ locale: code === 'zh-Hans' ? 'zh-CN' : code, viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
  const page = await ctx.newPage(), own = page; page.setDefaultTimeout(15_000)
  page.on('pageerror', e => { console.error(`${code} page:`, e.message); process.exitCode = 1 })
  const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1', 'accept-language': code } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
  const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
  const look = async (name: string, page = own) => {
    await page.waitForTimeout(700)
    if (shots) await page.screenshot({ path: join(shots, `${code}-${name}.png`) })
    const found = await page.evaluate(() => [...document.querySelectorAll('body *')].flatMap(e => {
      const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(), s = getComputedStyle(e), r = e.getBoundingClientRect()
      if (!own || !r.width || s.visibility === 'hidden') return []
      return [{ own, cut: !r.height || s.overflowX !== 'visible' && s.overflowX !== 'auto' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2) || r.right > innerWidth + 1 }]
    }))
    for (const { own, cut } of found) {
      if (cut) console.log(`${code} ${name} cut: ${own.slice(0, 80)}`)
      if (code !== 'ru' && /\p{Script=Cyrillic}/u.test(own) && own !== 'Русский' || code === 'en' && /\p{Script=Han}/u.test(own) && own !== '简体中文') { console.log(`${code} ${name} another language: ${own.slice(0, 80)}`); process.exitCode = 1 }
      if (code === 'zh-Hans' && /[a-z]{3,} [a-z]{2,} [a-z]{2,}/.test(own)) console.log(`${code} ${name} English?: ${own.slice(0, 80)}`)
    }
  }
  try {
  await page.goto(BASE); await page.locator('input[type=password]').waitFor(); assert.equal(await page.locator('html').getAttribute('lang'), code); await look('sign-up')
  const me = (await post('/api/auth/signup', { email: `${code.toLowerCase()}@example.com`, name: 'Ann Lee', password: 'e2e-password-1' })).user.id as string
  // whoever comes back sees another title than the first one did
  const back = await browser.newContext({ locale: code === 'zh-Hans' ? 'zh-CN' : code, viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }), door = await back.newPage()
  await door.goto(BASE); await door.getByRole('heading', { name: ui['ui.login.title'], exact: true }).waitFor({ timeout: 15_000 }); await look('sign-in', door); await back.close()
  const id = (s: string) => `${code}-${s}`, t = read(`${code}/templates.json`) as Record<string, string>
  await put('orgs', { id: id('o'), name: 'Studio', createdAt: 1 })
  for (const name of ['dev', 'checker']) await put('agents', { id: id(name), orgId: id('o'), name, engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', maxTurns: 20, budgetUsd: 1, timeoutMin: 5, secrets: [], createdAt: 1 })
  await put('subscriptions', { id: id('s'), orgId: id('o'), name: 'Claude Max', provider: 'anthropic', kind: 'plan', models: ['claude-haiku-5-5'], createdAt: 1 })
  await put('projects', { id: id('p'), orgId: id('o'), name: 'Site', key: 'SIT', createdAt: 1 })
  const step = (key: string) => t[`templates.${key}`]
  const node = (n: string, x: number, data: Record<string, unknown>) => ({ id: n, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: id('f'), projectId: id('p'), name: 'Main', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: step('new_project.to_do'), channel: 'cron', schedule: { mode: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' } }), node('work', 300, { kind: 'step', title: step('task_marks.in_progress'), agent: 'dev' }), node('check', 600, { kind: 'step', title: step('icons.code_review'), agent: 'checker' }),
      node('look', 900, { kind: 'human', title: step('icons.take_a_look'), icon: 'eye' }), node('done', 1200, { kind: 'end', title: ui['shared.flow_edit.done'] })],
    edges: [['in', 'work'], ['work', 'check'], ['check', 'look'], ['look', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const task = (n: string, key: number, title: string, stepId: string, more = {}) => put('tasks', { id: id(n), projectId: id('p'), flowId: id('f'), key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: Date.now(), updatedAt: Date.now(), log: [], ...more })
  await task('t1', 1, 'Pay button', 'look', { state: 'waiting', assignee: me, costUsd: 1.87, checklist: [{ text: 'Draw', done: true }, { text: 'Ship', done: false }] })
  await task('t2', 2, 'Export', 'done', { state: 'done' }); await task('t3', 3, 'Fonts', 'in')
  await task('t4', 4, 'Search', 'work')   // the fake agent works: what the server writes into its history is on the page
  await page.goto(`${BASE}/#/cycle/${id('f')}`); await page.reload()
  const tab = (key: string) => page.locator('header').getByRole('button', { name: ui[key], exact: true }).click()
  await tab('ui.app.board'); await page.locator('[data-task]').first().waitFor(); await page.waitForTimeout(3000); await look('board')
  await tab('ui.app.list'); await look('list'); await tab('ui.app.flow'); await look('flow'); await tab('ui.app.board')
  await page.locator(`[data-task="${id('t4')}"]`).click(); await page.getByTitle(ui['ui.task_panel.delete_task']).waitFor(); await look('task')
  await page.keyboard.press('Escape')
  // who asked this machine for what: a sign-in is told from the input of a flow
  await page.route('**/api/runtimes/here/*/acts', r => r.fulfill({ json: { acts: [], log: ['login:claude-code', 'install:git', 'update:codex'].map((act, i) => ({ id: `a${i}`, act, user: me, at: Date.now(), state: 'ok' })) } }))
  for (const [name, view] of [['settings', 'settings'], ['subscriptions', 'subs'], ['runtimes', 'runtimes'], ['agents', 'agents'], ['skills', 'skills'], ['connectors', 'mcp'], ['secrets', 'secrets'], ['project', 'project-settings'], ['account', 'account'], ['appearance', 'appearance']]) {
    await page.evaluate(v => localStorage.setItem('view', v), view)
    await page.goto(BASE); await page.reload(); await page.locator('aside, nav').first().waitFor(); await look(name)
    if (name === 'subscriptions') { await page.getByText('Claude Max').first().click(); await page.getByText(ui['ui.subscriptions.provider'], { exact: true }).waitFor(); await look('subscription') }
    if (name === 'runtimes') { await page.getByText(ui['shared.runner.this_computer']).first().click(); await page.getByText(ui['ui.agent_trace.audit'], { exact: true }).waitFor(); await page.getByText(ui['ui.agent_trace.audit'], { exact: true }).scrollIntoViewIfNeeded(); await look('runtime') }
  }
  // the language is changed by a tile and stays with the person
  const other = code === 'en' ? 'ru' : 'en'
  await page.locator(`button[lang="${other}"]`).click(); await page.locator(`html[lang="${other}"]`).waitFor(); await page.reload(); await page.locator(`html[lang="${other}"]`).waitFor()
  } catch (e) { if (shots) await page.screenshot({ path: join(shots, `${code}-failed.png`) }); throw e }
  await ctx.close()
}
try { for (const r of await Promise.allSettled((read('languages.json') as { code: string }[]).map(l => inOne(l.code)))) if (r.status === 'rejected') { console.error(r.reason); process.exitCode = 1 } }
finally { await browser.close(); walk.kill() }
console.log(process.exitCode ? 'FAILED' : 'ok')
