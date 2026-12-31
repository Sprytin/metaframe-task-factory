import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

test('UI spacing and corners stay on the design scale', () => {
  const root = new URL('../../src/', import.meta.url)
  const steps = [0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 11, 12, 14, 16]
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  const read = (file: string) => readFileSync(new URL(file, root), 'utf8').replace(/\/\*[^]*?\*\//g, '')
  const css = files.filter(f => f.endsWith('.css')).map(read).join('\n')
  const pixels = ['auto', '0', '1px', ...steps.map(n => n * 4 + 'px')]
  for (const [, key, value] of css.matchAll(/(--spacing[\w-]*):\s*([^;]+);/g)) {
    if (key === '--spacing') assert.equal(value, '0.25rem')
    else if (key === '--spacing-dialog') assert.equal(value, '10vh')
    else if (!/^calc\(var\(--radius-\w+\) - var\(--radius-\w+\)\)$/.test(value)) assert.ok(pixels.includes(value), key)
  }
  const radiusVars = [...css.matchAll(/--radius-([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value])
  assert.deepEqual(Object.fromEntries(radiusVars), {
    sm: '4px', md: '6px', lg: '8px', xl: '12px', '2xl': '16px', '3xl': '20px', full: '9999px',
  })
  const radii = radiusVars.map(([name]) => name)
  const corners = ['inherit', '50%', '0', ...radii.map(r => 'var(--radius-' + r + ')')]
  const errors: string[] = []
  // Only fixed offsets to line up icons, thread guides and the Markdown actions; a thread over a pane keeps its header's room.
  const offsets = ['mt-[2.5px]', 'mt-[3px]', 'mt-[7px]', 'ml-[22px]', 'ml-[30px]', 'ml-[34px]',
    'pl-[34px]', 'pl-[38px]', 'pl-[52px]', 'pr-[84px]', 'pt-[inherit]']
  const space = [...steps.map(String), 'px', 'auto', 'menu', 'group', 'card', 'node', 'dialog', 'segment']
  for (const file of files) {
    // the Liquid Glass kit is a verbatim copy of its own (src/liquid-glass/UPSTREAM)
    if (!/\.(tsx?|css)$/.test(file) || file.startsWith('liquid-glass/')) continue
    const source = read(file)
    for (const [token, value] of source.matchAll(/\b(?:[pm][xytrblse]?|gap(?:-[xy])?|space-[xy])-(\[[^\]]+\]|[\w.]+)/g)) {
      if (!space.includes(value) && !offsets.includes(token)) errors.push(file + ' ' + token)
    }
    for (const [token, value] of source.matchAll(/\brounded-(?:[tblrse]{1,2}-)?(\[[^\]]+\]|[\w]+)/g)) {
      if (![...radii, 'none', '[inherit]'].includes(value)) errors.push(file + ' ' + token)
    }
    // Text sizes are the scale's tokens; px only for captions and badges under it, the sign-in screens and emoji.
    for (const [token, value] of source.matchAll(/\btext-(\[\d[^\]]*\]|\d?xl\b)/g)) {
      if (!['xl', '[10px]', '[11px]', '[15px]', '[26px]', '[20px]', '[24px]'].includes(value)) errors.push(file + ' ' + token)
    }
    // The head of a part of a page has one look everywhere: `sectionTitle` (src/ui.tsx), never its own size.
    for (const [tag] of source.matchAll(/<h2 className=(?!\{sectionTitle\}|\{`[^`]*\$\{sectionTitle\})[^>]*>/g)) errors.push(file + ' ' + tag)
    // A page's own copy of the section head or of the card look (12px, faint fill) instead of the tokens.
    if (!file.endsWith('ui.tsx')) {
      for (const [hit] of source.matchAll(/text-xs font-semibold text-zinc-400|rounded-xl bg-white\/\[0\.0[34]\] p-[46]\b/g)) errors.push(file + ' ' + hit)
    }
    if (/\b(?:border\w*Radius|(?:margin|padding)[A-Z]\w*)\s*:|style=\{\{[^}]*\b(?:margin|padding|gap|rowGap|columnGap)\s*:/.test(source)) errors.push(file + ' inline style')
  }
  for (const [rule, prop, value] of css.matchAll(/\b(padding[\w-]*|margin[\w-]*|gap|border[\w-]*radius)\s*:\s*([^;}]+)/g)) {
    // Glass header overlap and centred, scrollbar-corrected list.
    if (['margin-top: -88px', 'padding-top: 88px', 'padding-top: 104px'].includes(rule) || value.startsWith('max(1.25rem,')) continue
    for (const part of value.trim().split(/\s+/)) {
      if (prop.endsWith('radius')) {
        if (!corners.includes(part)) errors.push(rule)
      } else if (!pixels.includes(part.replace(/^-/, ''))) errors.push(rule)
    }
  }
  assert.deepEqual(errors, [])
})
