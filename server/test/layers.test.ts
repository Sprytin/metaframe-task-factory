import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'

// The layers, checked: what may import what.
const root = resolve(import.meta.dirname, '../..')
/** Rules both sides follow: the only files of src/ the server may take. They know no React, Dexie, DOM or Node, and take only one another. */
const SHARED = new Set(['cron', 'cycle', 'draft', 'fields', 'flow-merge', 'i18n', 'keys', 'models', 'new-project', 'people', 'queue', 'receipt-state', 'sessions',
  'start-at', 'start', 'stepTime', 'steps', 'templates', 'theirs', 'thread', 'told'].map(f => `src/${f}.ts`))
/** Cycles that are there today, The list only gets shorter. */
const KNOWN_CYCLES = ['src/Login.tsx src/Orgs.tsx']
/** Copied as it is from outside (src/liquid-glass/UPSTREAM): its exports are not ours to prune. */
const GLASS = 'src/liquid-glass/'

const files = ['src', 'server', 'e2e'].flatMap(d => readdirSync(join(root, d), { recursive: true, encoding: 'utf8' }).map(f => `${d}/${f}`)).filter(f => /\.(tsx?|mjs)$/.test(f))
const text = new Map(files.map(f => [f, readFileSync(join(root, f), 'utf8')]))
interface Import { to: string; type?: boolean; lazy?: boolean }
/** Static and lazy imports and re-exports; a file of ours by its path from the root, a package by its name. */
function importsOf(file: string): Import[] {
  const path = (spec: string) => {
    if (!spec.startsWith('.')) return spec
    const p = relative(root, resolve(root, file, '..', spec))
    return ['', '.ts', '.tsx'].map(e => p + e).find(f => existsSync(join(root, f)) && /\.\w+$/.test(f)) ?? p
  }
  const found: Import[] = []
  for (const [, type, names, spec] of text.get(file)!.matchAll(/^(?:import|export)\s+(type\s)?(?:([^'"]*?)\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
    const list = names?.match(/^\{([^}]*)\}$/)?.[1].split(',').map(n => n.trim()).filter(Boolean)
    found.push({ to: path(spec), type: !!type || !!list?.length && list.every(n => n.startsWith('type ')) })
  }
  for (const [, spec] of text.get(file)!.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push({ to: path(spec), lazy: true })
  return found
}
const graph = new Map(files.map(f => [f, importsOf(f)]))
const wrong = (bad: (from: string, to: string) => boolean) => files.flatMap(f => graph.get(f)!.filter(i => bad(f, i.to)).map(i => `${f} -> ${i.to}`))
const product = (f: string) => f.startsWith('src/') || f.startsWith('server/') && !f.startsWith('server/test/')

test('imports are read', () => {
  assert.ok(graph.get('server/main.ts')!.some(i => i.to === 'server/app.ts'))
  assert.ok(graph.get('src/main.tsx')!.some(i => i.to === 'src/root.tsx'))
  for (const f of SHARED) assert.ok(text.has(f), `${f} is gone: take it off the list`)
})

test('the server takes from src/ only the shared rules, and they take nothing but one another', () => {
  assert.deepEqual(wrong((from, to) => product(from) && from.startsWith('server/') && to.startsWith('src/') && !SHARED.has(to)), [])
  assert.deepEqual(wrong((from, to) => SHARED.has(from) && !SHARED.has(to) && to !== 'intl-messageformat'), [])
})

test('the interface never imports the server, and the product never imports its tests', () => {
  assert.deepEqual(wrong((from, to) => from.startsWith('src/') && to.startsWith('server/')), [])
  assert.deepEqual(wrong((from, to) => product(from) && (to.startsWith('server/test/') || to.startsWith('e2e/'))), [])
})

test('data and rules (.ts) take nothing from the screens (.tsx), types included', () => {
  assert.deepEqual(wrong((from, to) => from.startsWith('src/') && !from.startsWith(GLASS) && from.endsWith('.ts') && to.endsWith('.tsx')), [])
})

test('Liquid Glass is reached through src/ui.tsx and knows nothing of the product', () => {
  assert.deepEqual(wrong((from, to) => to.startsWith(GLASS) && !from.startsWith(GLASS) && from !== 'src/ui.tsx'), [])
  assert.deepEqual(wrong((from, to) => from.startsWith(GLASS) && /^(src|server)\//.test(to) && !to.startsWith(GLASS)), [])
})

test('no import cycles (types and lazy imports aside: neither is there when a file loads)', () => {
  const next = (f: string) => graph.get(f)?.filter(i => !i.type && !i.lazy && graph.has(i.to)).map(i => i.to) ?? []
  const reach = (from: string) => { const seen = new Set<string>(), todo = next(from); while (todo.length) { const f = todo.pop()!; if (!seen.has(f)) { seen.add(f); todo.push(...next(f)) } } return seen }
  const reached = new Map(files.map(f => [f, reach(f)]))
  const cycles = new Set(files.filter(f => reached.get(f)!.has(f)).map(f => files.filter(o => reached.get(f)!.has(o) && reached.get(o)!.has(f)).sort().join(' ')))
  assert.deepEqual([...cycles].sort(), KNOWN_CYCLES)
})

test('nothing is exported that nobody names', () => {
  const words = new Map<string, number>()
  for (const s of text.values()) for (const w of s.match(/[\w$]+/g) ?? []) words.set(w, (words.get(w) ?? 0) + 1)
  const dead = files.filter(f => !f.startsWith(GLASS)).flatMap(f => [...text.get(f)!.matchAll(/^export\s+(?:async\s+)?(?:const|let|function\*?|class|type|interface)\s+([\w$]+)/gm)].filter(m => words.get(m[1]) === 1).map(m => `${f} ${m[1]}`))
  assert.deepEqual(dead, [])
})

test('no two files are told apart only by the case of their names: a Mac takes ./receipt for Receipt.tsx', () => {
  const seen = new Map<string, string>()
  for (const f of files) {
    const name = f.replace(/\.\w+$/, '').toLowerCase()
    assert.equal(seen.get(name), undefined, `${f} and ${seen.get(name)}`)
    seen.set(name, f)
  }
})
