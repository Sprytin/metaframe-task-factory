// Dictation in any text field: small streaming recognizers that belong to this server, not to the machine of
// whoever runs it. sherpa-onnx (Apache-2.0) on the CPU, one thread, ~150 MB a language once used; the models come from
// sherpa-onnx's releases into <data>/here/voice on the first start. The page sends 16 kHz PCM in short pieces and gets
// the words back with every piece: plain requests, no socket.
import { tr } from './lang.ts'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError } from './auth.ts'

const RELEASES = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models'
export const VOICE_MODELS = {
  ru: { name: 'sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16', encoder: 'encoder.int8.onnx', decoder: 'decoder.onnx', joiner: 'joiner.int8.onnx' },
  en: { name: 'sherpa-onnx-streaming-zipformer-en-20M-2023-02-17', encoder: 'encoder-epoch-99-avg-1.int8.onnx', decoder: 'decoder-epoch-99-avg-1.onnx', joiner: 'joiner-epoch-99-avg-1.int8.onnx' },
}
export type Lang = keyof typeof VOICE_MODELS
export const isLang = (v: unknown): v is Lang => typeof v === 'string' && Object.hasOwn(VOICE_MODELS, v)

/** One utterance being recognized: audio in, the words so far out. A pause ends a phrase: `done` keeps it. */
export interface Stream { feed(samples: Float32Array): void; finish(): void; text(): string; pause(): boolean; next(): void }
export interface Engine { open(lang: Lang): Stream }

/** The real engine: one recognizer a language, made on its first use and kept. */
export function sherpaEngine(dir: string): Engine {
  const made = new Map<Lang, any>()
  return {
    open(lang) {
      let r = made.get(lang)
      if (!r) {
        const m = VOICE_MODELS[lang], at = join(dir, m.name)
        const sherpa = createRequire(import.meta.url)('sherpa-onnx-node')
        r = new sherpa.OnlineRecognizer({
          featConfig: { sampleRate: 16000, featureDim: 80 },
          modelConfig: { transducer: { encoder: join(at, m.encoder), decoder: join(at, m.decoder), joiner: join(at, m.joiner) }, tokens: join(at, 'tokens.txt'), numThreads: 1, provider: 'cpu', debug: 0 },
          decodingMethod: 'greedy_search', enableEndpoint: 1, rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: 0.8, rule3MinUtteranceLength: 20,
        })
        made.set(lang, r)
      }
      const s = r.createStream(), run = () => { while (r.isReady(s)) r.decode(s) }
      return {
        feed(samples) { s.acceptWaveform({ samples, sampleRate: 16000 }); run() },
        finish() { s.inputFinished(); run() },
        text: () => String(r.getResult(s).text ?? ''),
        pause: () => r.isEndpoint(s),
        next: () => r.reset(s),
      }
    },
  }
}

interface Session { user: string; lang: Lang; stream: Stream; done: string; at: number }
const IDLE_MS = 30_000, MAX_PIECE = 128_000   // 4 s of 16-bit audio a request at most
/** Audio a person may send in a minute: speech comes in real time, the rest is slack for a slow network. */
const HEARD_PER_MINUTE = 90 * 16_000

export class Voice {
  private sessions = new Map<string, Session>()
  private heard = new Map<string, { at: number; n: number }[]>()
  private fetching = new Map<Lang, Promise<void>>()
  readonly dir: string
  private engine: Engine
  private log: (s: string) => void
  constructor(dir: string, opts: { engine?: Engine; log?: (s: string) => void } = {}) {
    this.dir = dir; this.engine = opts.engine ?? sherpaEngine(dir); this.log = opts.log ?? (() => {})
  }

  ready(lang: Lang) { const m = VOICE_MODELS[lang]; return existsSync(join(this.dir, m.name, m.encoder)) }

  /** Brings the models that are missing; the server starts without waiting. */
  prepare() { return Promise.all((Object.keys(VOICE_MODELS) as Lang[]).map(l => this.fetch(l))) }

  private fetch(lang: Lang) {
    if (this.ready(lang)) return Promise.resolve()
    let p = this.fetching.get(lang)
    if (!p) {
      const m = VOICE_MODELS[lang], tmp = join(this.dir, `.${m.name}-${randomUUID()}`)
      p = (async () => {
        mkdirSync(tmp, { recursive: true })
        const r = await fetch(`${RELEASES}/${m.name}.tar.bz2`)
        if (!r.ok) throw new Error(`${m.name}: ${r.status}`)
        writeFileSync(join(tmp, 'm.tar.bz2'), Buffer.from(await r.arrayBuffer()))
        await promisify(execFile)('tar', ['xjf', 'm.tar.bz2', ...[m.encoder, m.decoder, m.joiner, 'tokens.txt'].map(f => `${m.name}/${f}`)], { cwd: tmp })
        rmSync(join(this.dir, m.name), { recursive: true, force: true })
        renameSync(join(tmp, m.name), join(this.dir, m.name))
        this.log(`model ${lang} ready`)
      })().catch(e => { this.log(`model ${lang} not fetched, no dictation in it: ${/bzip2: .*(exec|not found)/i.test(e.message) ? 'install bzip2 and start again' : e.message}`) }).finally(() => { rmSync(tmp, { recursive: true, force: true }); this.fetching.delete(lang) })
      this.fetching.set(lang, p)
    }
    return p
  }

  /** A new dictation; a person has one at a time, so an older one of theirs ends here. */
  start(user: string, lang: Lang): string | undefined {
    const now = Date.now()
    for (const [id, s] of this.sessions) if (s.user === user || now - s.at > IDLE_MS) this.sessions.delete(id)
    if (!this.ready(lang)) { void this.fetch(lang); return undefined }
    const id = randomUUID()
    this.sessions.set(id, { user, lang, stream: this.engine.open(lang), done: '', at: now })
    return id
  }

  /** A piece of 16 kHz 16-bit mono audio; `end` closes the dictation after it. The words so far: `done` is settled, `live` may still change. */
  feed(user: string, id: string, pcm: Buffer, end = false): { done: string; live: string } | undefined {
    const s = this.sessions.get(id)
    if (!s || s.user !== user) return undefined
    if (pcm.length > MAX_PIECE) throw new RangeError('piece too large')
    s.at = Date.now()
    const n = pcm.length >> 1
    if (this.heard.size > 10_000) for (const [u, l] of this.heard) if (!l.some(x => s.at - x.at < 60_000)) this.heard.delete(u)
    const recent = (this.heard.get(user) ?? []).filter(x => s.at - x.at < 60_000)
    if (recent.reduce((a, x) => a + x.n, n) > HEARD_PER_MINUTE) throw new HttpError(429, tr('server.voice.the_dictation_is_too_long'))
    recent.push({ at: s.at, n }); this.heard.set(user, recent)
    const samples = new Float32Array(n)
    for (let i = 0; i < n; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768
    if (n) s.stream.feed(samples)
    if (end) s.stream.finish()
    const words = (t: string) => t.trim().toLowerCase()   // the English model shouts
    if (s.stream.pause()) {
      s.done = [s.done, words(s.stream.text())].filter(Boolean).join(' ')
      s.stream.next()
    }
    const live = words(s.stream.text())
    if (end) { this.sessions.delete(id); return { done: [s.done, live].filter(Boolean).join(' '), live: '' } }
    return { done: s.done, live }
  }
}
