/**
 * Draws docs/media/social.png, the picture GitHub shows with a link to the repository: the mark, the name and what it is for.
 * GitHub takes it by hand: the repository's Settings → Social preview.
 * Run: node e2e/shoot-social.ts
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, out = join(root, 'docs/media/social.png')
const base64 = (file: string) => readFileSync(join(root, file)).toString('base64')
const cache = join(homedir(), '.cache/ms-playwright'), shell = existsSync(cache) ? readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1) : undefined
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? (shell && join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell')) })
const page = await browser.newPage({ viewport: { width: 1280, height: 640 } })
await page.setContent(`<style>
  @font-face { font-family: Pen; src: url(data:font/woff2;base64,${base64('node_modules/@fontsource/homemade-apple/files/homemade-apple-latin-400-normal.woff2')}) }
  @font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${base64('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')}) }
  body { margin: 0; height: 640px; box-sizing: border-box; padding: 0 96px; display: flex; flex-direction: column; justify-content: center; gap: 56px; font-family: Inter; color: #f4f4ff;
    background: radial-gradient(900px 600px at 88% 8%, #3a2a86, transparent 70%), radial-gradient(800px 520px at 5% 100%, #1d2a6b, transparent 70%), #0b0c1e }
  .brand { display: flex; align-items: center; gap: 34px } svg { width: 168px; height: 168px }
  .pen { font: 76px/1.6 Pen; padding: 12px 16px 0 6px; background: linear-gradient(100deg, #9a88ff, #b44dff); -webkit-background-clip: text; color: transparent }
  .sub { font-size: 27px; letter-spacing: .3em; text-transform: uppercase; color: #a3a9d6; margin: -14px 0 0 12px }
  p { margin: 0; font-size: 50px; line-height: 1.28; font-weight: 600; letter-spacing: -.015em; text-wrap: balance }
</style><div class=brand>${readFileSync(join(root, 'public/favicon.svg'), 'utf8')}<div><div class=pen>MetaFrame</div><div class=sub>Task Factory</div></div></div>
<p>A board where AI agents do the tasks, and you decide what is ready.</p>`)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: out })
await browser.close()
assert.ok(statSync(out).size < 1e6, 'GitHub takes up to 1 MB')
