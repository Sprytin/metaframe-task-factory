import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { VOICE_MODELS, type Engine } from '../voice.ts'
import { freePort } from './port.ts'

// dictation: a person's audio in pieces, the words back with each piece; a pause settles a phrase
const dir = mkdtempSync(join(tmpdir(), 'sdlc-voice-'))
const port = await freePort(), base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, openSignup: true, log: () => {} })
await app.listen()
after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

// a recognizer that hears a word in every 1600 samples (0.1 s) of sound and a pause in a piece of silence
const fake: Engine = {
  open(lang) {
    let words: string[] = [], paused = false
    return {
      feed(s) { if (s.every(x => x === 0)) { paused = words.length > 0; return } for (let i = 0; i < s.length; i += 1600) words.push(lang === 'en' ? `WORD${words.length + 1}` : `слово${words.length + 1}`) },
      finish() {}, text: () => words.join(' '), pause: () => paused, next() { words = []; paused = false },
    }
  },
}
const sound = (n: number) => Buffer.alloc(n * 2, 1), silence = (n: number) => Buffer.alloc(n * 2)

async function client(email: string) {
  const r = await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'x-sdlc': '1' }, body: JSON.stringify({ email, name: 'a', password: 'long-enough-1' }) })
  const cookie = r.headers.get('set-cookie')!.split(';')[0]
  return async (path: string, body?: Buffer) => { const res = await fetch(base + path, { method: 'POST', headers: { 'x-sdlc': '1', cookie }, body: body as never }); return { status: res.status, body: await res.json() as any } }
}

test('no models yet: the server says so and goes on', async () => {
  const ann = await client('a@x.io')
  const r = await ann('/api/voice?lang=ru')
  assert.equal(r.status, 503)
  assert.match(r.body.error, /загружается/)
})

test('words come back as they are spoken, a pause settles them, the end gives the whole text', async () => {
  for (const m of Object.values(VOICE_MODELS)) { mkdirSync(join(dir, 'data/here/voice', m.name), { recursive: true }); writeFileSync(join(dir, 'data/here/voice', m.name, m.encoder), '') }
  ;(app.voice as any).engine = fake
  const ann = await client('b@x.io'), bob = await client('c@x.io')
  assert.equal((await fetch(base + '/api/voice', { method: 'POST', headers: { 'x-sdlc': '1' } })).status, 401)
  assert.equal((await ann('/api/voice?lang=de')).status, 400)
  const { id } = (await ann('/api/voice?lang=ru')).body
  assert.deepEqual((await ann(`/api/voice/${id}`, sound(3200))).body, { done: '', live: 'слово1 слово2' })
  assert.deepEqual((await ann(`/api/voice/${id}`, silence(1600))).body, { done: 'слово1 слово2', live: '' })
  assert.equal((await bob(`/api/voice/${id}`, sound(1600))).status, 404, 'somebody else’s dictation is not theirs to feed')
  assert.deepEqual((await ann(`/api/voice/${id}?end`, sound(1600))).body, { done: 'слово1 слово2 слово1', live: '' })
  assert.equal((await ann(`/api/voice/${id}`, sound(1600))).status, 404, 'ended')
  const en = (await ann('/api/voice?lang=en')).body.id
  assert.deepEqual((await ann(`/api/voice/${en}?end`, sound(1600))).body, { done: 'word1', live: '' }, 'English comes in small letters')
  assert.equal((await ann(`/api/voice/${en}`, Buffer.alloc(130_000))).status, 413)
})

test('a minute takes at most 90 s of audio from one person, so dictation open to anyone signed up cannot load the server', async () => {
  const ann = await client('d@x.io'), bob = await client('e@x.io')
  const { id } = (await ann('/api/voice?lang=ru')).body
  for (let i = 0; i < 22; i++) assert.equal((await ann(`/api/voice/${id}`, sound(64_000))).status, 200)
  const r = await ann(`/api/voice/${id}`, sound(64_000))
  assert.equal(r.status, 429); assert.match(r.body.error, /подождите минуту/)
  const other = (await bob('/api/voice?lang=ru')).body.id
  assert.equal((await bob(`/api/voice/${other}`, sound(1600))).status, 200, 'another person goes on')
})
