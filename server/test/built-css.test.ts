import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'

async function builtCss() {
  const made = await build({ root: fileURLToPath(new URL('../..', import.meta.url)), logLevel: 'silent', build: { write: false } })
  return [made].flat().flatMap(m => 'output' in m ? m.output : [])
    .map(f => f.type === 'asset' && f.fileName.endsWith('.css') ? String(f.source) : '').join('\n')
}
const css = await builtCss()

// Chrome reads only `backdrop-filter`, an older Safari only `-webkit-`. The build writes both from the plain line;
// a hand-written prefix after it makes the build drop the plain one, and the glass is see-through in prod, not in dev.
test('the built CSS keeps every blur both plain and prefixed', () => {
  const rules = css.split(/[{}]/).filter(r => /(^|;)(-webkit-)?backdrop-filter:/.test(r))
  assert.ok(rules.length > 10, `only ${rules.length} rules with a blur: is it the app's CSS?`)
  const value = (rule: string, key: string) => rule.split(';').find(d => d.startsWith(key + ':'))?.slice(key.length + 1)
  assert.deepEqual(rules.filter(r => value(r, 'backdrop-filter') !== value(r, '-webkit-backdrop-filter')), [])
})

// An endless animation at the screen's own rate took a whole processor core with three agents at work.
test('what moves without end moves in steps', () => {
  const css = ['index', 'promo'].map(f => readFileSync(new URL(`../../src/${f}.css`, import.meta.url), 'utf8')).join('\n').replace(/\/\*[^]*?\*\//g, '')
  const endless = [...css.matchAll(/(?:animation|--animate-[\w-]+):([^;}]*\binfinite\b[^;}]*)/g)].map(m => m[1].trim())
  assert.ok(endless.length > 10, `only ${endless.length} endless animations: is it the app's CSS?`)
  assert.deepEqual(endless.filter(a => !a.includes('steps(') && !a.startsWith('logo-hop ')), [])   // the hop steps in its keyframes
  assert.doesNotMatch(css.match(/@keyframes logo-hop \{[^]*?\n\}/)![0], /cubic-bezier|ease/)
})

// an animated angle in the gradient drew every working card anew each frame, and the board lagged
test('the light round a working card is only turned, never redrawn', () => {
  assert.match(css, /@keyframes run-edge\s*\{\s*(to|100%)\s*\{\s*rotate:\s*360deg;?\s*\}\s*\}/)
})
