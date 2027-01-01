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

// A blur under a moving panel is drawn anew at every frame: on a MacBook the task sheet came at 20-30 frames a second.
test('what slides or pops open blurs nothing until it stands', () => {
  const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8')
  for (const [rule, motion] of [['.anim-sheet', 'sheet-in'], ['.anim-side.over', 'side-in'], [':is(.popover, .scrim > *).anim-pop', 'pop-in']]) {
    const own = css.split('\n').find(l => l.startsWith(`${rule} {`)) ?? ''
    const ms = new RegExp(`${motion} (\\d+)ms`).exec(own)?.[1]
    assert.ok(ms && new RegExp(`frost \\d+ms ease-out ${ms}ms backwards`).test(own), `${rule}: ${own}`)
  }
  assert.match(css, /@keyframes frost \{ 0%, 1% \{ backdrop-filter: none;/)
  assert.match(css, /\.exiting, \.exiting \* \{[^}]*backdrop-filter: none !important/)
})

// The reviewer's catch: a light dialog came nearly white and turned grey, the rule for all light glass outweighing its own.
test('a light dialog moves in its own colour, and no light runs under its blur', () => {
  const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8')
  const light = css.split('\n').filter(l => l.startsWith('html[data-theme="light"]') && l.includes('--still'))
  assert.equal(light.filter(l => l.includes('.scrim > *')).length, 1, light.join('\n'))
  assert.match(css, /html:has\(\.scrim\)[^{]*\.run-light[^{]*::after \{ animation-play-state: paused/)
})
