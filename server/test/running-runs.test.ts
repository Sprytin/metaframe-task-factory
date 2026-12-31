import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

// a running run is written twice a second; a live query that finds the running ones by reading every run of an
// org (35 MB on a real board) read them all again each time, and the board lagged. The `status` index reads the running ones only.
test('the running runs are found by their status, not by reading all runs', () => {
  const src = new URL('../../src/', import.meta.url)
  assert.match(readFileSync(new URL('db.ts', src), 'utf8'), /runs: '[^']*\bstatus\b/)
  for (const f of readdirSync(src).filter(f => /\.tsx?$/.test(f))) {
    const code = readFileSync(new URL(f, src), 'utf8')
    assert.doesNotMatch(code, /db\.runs\.where\('(orgId|taskId)'\)[^\n]*\.filter\(r => r\.status === 'running'\)/, f)
  }
})

// «Завершено» opened drew its 114 cards in one go and the board froze; a long column draws a screenful at a time.
test('a column\'s resting cards are drawn gradually, not all at once', () => {
  const code = readFileSync(new URL('../../src/Tablo.tsx', import.meta.url), 'utf8')
  assert.match(code, /<Gradually items=\{c\.rest\}>/)
  assert.doesNotMatch(code, /c\.rest\.map\(/)
})

// typing a comment lagged; each key redrew the whole thread, each message building new date formatters.
test('a key typed into a task\'s comment redraws the field, not the thread', () => {
  const code = readFileSync(new URL('../../src/TaskPanel.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(code, /toLocale(Date|Time)?String\(/)
  assert.match(code, /<DraftBox spot=\{spot\}/)
  assert.doesNotMatch(code, /text: comment/)
})
