// Dictation into any text field: the audio goes to this server in short pieces (server/voice.ts) and the
// words come back while one speaks. The field holds the text all along; a copy laid over it shows the words that may
// still change grey and dotted, as macOS dictation does. Tap again: done, a pause does not end it. Esc: the field as it was.
// The field changed by someone else (sent, cleared, typed into) or gone with its screen: dictation ends and leaves it be.
import { locale, tr } from './i18n'
import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react'
import { Mic, MicOff } from 'lucide-react'

type Field = HTMLTextAreaElement | HTMLInputElement
type Lang = 'ru' | 'en'
interface State { field: Field | null; phase: 'idle' | 'starting' | 'rec' | 'error'; level: number; lang: Lang; error: string }

let state: State = { field: null, phase: 'idle', level: 0, lang: (localStorage.getItem('sdlc.voice.lang') as Lang) || (locale() === 'ru' ? 'ru' : 'en'), error: '' }
const subs = new Set<() => void>()
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach(f => f()) }
const useVoice = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => state)

/** A text field this works in: a textarea or a plain text input that one may type into. */
const dictable = (el: EventTarget | null): el is Field =>
  (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ['text', 'search'].includes(el.type))) && !el.readOnly && !el.disabled

/** React keeps the field's value: it is told through the input event a person's typing makes. */
function put(field: Field, v: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, v)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

const WORKLET = `registerProcessor('pcm', class extends AudioWorkletProcessor {
  process(i) { const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true }
})`

type How = 'keep' | 'undo' | 'drop'
let stop: ((how: How) => void) | null = null

function toggle(field: Field) {
  if (stop) { const same = state.field === field; stop('keep'); if (same) return }
  void start(field)
}

async function start(field: Field) {
  const original = field.value, from = field.selectionStart ?? original.length, to = field.selectionEnd ?? from
  const before = original.slice(0, from), after = original.slice(to)
  let head = before, settled = '', live = '', mine = original, id = '', lang = state.lang, over = false
  set({ field, phase: 'starting', level: 0, error: '' })
  const mirror = new Mirror(field)
  const text = () => { const said = [settled, live].filter(Boolean).join(' '); return said ? join(head, said) : head }
  const show = () => { const t = text(); put(field, t + after); mine = field.value; field.setSelectionRange(t.length, t.length); mirror.draw(head, settled, live, after) }
  show()

  let media: MediaStream | undefined, ctx: AudioContext | undefined, tick: ReturnType<typeof setInterval> | undefined, pending: number[] = [], busy = false
  const finish = async (how: How) => {
    if (over) return
    if (how === 'keep' && field.value !== mine) how = 'drop'
    over = true; stop = null
    clearInterval(tick); media?.getTracks().forEach(t => t.stop()); void ctx?.close()
    document.removeEventListener('keydown', esc, true)
    if (how !== 'undo' && id) { const r = await send(true).catch(() => null); if (r) { settled = r.done; live = '' } }
    mirror.remove()
    if (how === 'undo') { put(field, original); field.setSelectionRange(from, to) } else if (how === 'keep') { put(field, text() + after); const n = text().length; field.setSelectionRange(n, n) }
    field.focus()
    if (state.phase !== 'error') set({ field: null, phase: 'idle', level: 0 })
  }
  const fail = (error: string) => { set({ phase: 'error', error }); void finish('keep'); setTimeout(() => { if (state.phase === 'error' && state.error === error) set({ field: null, phase: 'idle', error: '' }) }, 4000) }
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); void finish('undo') } }
  document.addEventListener('keydown', esc, true)
  stop = how => void finish(how)

  const open = async () => {
    const r = await fetch(`/api/voice?lang=${lang}`, { method: 'POST', headers: { 'x-sdlc': '1' } })
    const b = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(b.error || tr('ui.voice.recognition_is_unavailable'))
    id = b.id
  }
  async function send(end = false): Promise<{ done: string; live: string } | null> {
    const pcm = Int16Array.from(pending.splice(0), x => Math.max(-32768, Math.min(32767, x * 32768)))
    const r = await fetch(`/api/voice/${id}${end ? '?end' : ''}`, { method: 'POST', headers: { 'x-sdlc': '1' }, body: pcm.buffer })
    return r.ok ? r.json() : null
  }
  // the language changes in the middle: what was said stays, the rest goes to the other model
  switchLang = async (l: Lang) => {
    if (l === lang) return
    localStorage.setItem('sdlc.voice.lang', l); set({ lang: l })
    if (id) { const r = await send(true).catch(() => null); if (r) { settled = r.done; live = '' } }
    head = text(); settled = ''; live = ''; lang = l; id = ''
    await open().catch(e => fail(e.message))
  }

  try {
    media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  } catch { return fail(tr('ui.voice.no_access_to_the_microphone')) }
  if (over) { media.getTracks().forEach(t => t.stop()); return }
  try { await open() } catch (e) { return fail((e as Error).message) }
  ctx = new AudioContext()
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
  await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url)
  const node = new AudioWorkletNode(ctx, 'pcm'), step = ctx.sampleRate / 16000
  let carry = 0
  node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    let sum = 0
    for (const x of data) sum += x * x
    set({ level: Math.min(1, Math.sqrt(sum / data.length) * 8) })
    for (; carry < data.length; carry += step) pending.push(data[Math.floor(carry)])
    carry -= data.length
  }
  ctx.createMediaStreamSource(media).connect(node)
  set({ phase: 'rec' })
  tick = setInterval(async () => {
    if (!field.isConnected) return void finish('drop')   // the field went away with its screen: the microphone goes too
    if (busy || over || !id || !pending.length) return
    busy = true
    const r = await send().catch(() => null)
    busy = false
    if (over) return
    if (field.value !== mine) return void finish('drop')
    if (!r) return fail(tr('ui.voice.recognition_was_interrupted'))
    if (r.done !== settled || r.live !== live) { settled = r.done; live = r.live; show() }
  }, 200)
}
let switchLang: (l: Lang) => Promise<void> = async l => { localStorage.setItem('sdlc.voice.lang', l); set({ lang: l }) }

/** Words go after what is there with a space; a sentence's first one gets its capital. */
function join(before: string, said: string) {
  const fresh = !before.trim() || /[.!?…]\s*$/.test(before)
  if (fresh) said = said[0].toUpperCase() + said.slice(1)
  return before + (before && !/\s$/.test(before) ? ' ' : '') + said
}

/** A copy of the field's text over it, the same font and box; the field's own letters go transparent meanwhile. */
class Mirror {
  el = document.createElement('div')
  private field: Field; private color: string; private caret: string; private hint: string; private raf = 0
  constructor(field: Field) {
    this.field = field
    const cs = getComputedStyle(field)
    this.color = field.style.color; this.caret = field.style.caretColor; this.hint = field.placeholder
    for (const p of ['font', 'letterSpacing', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'textAlign', 'textIndent', 'tabSize'] as const) this.el.style[p] = cs[p]
    Object.assign(this.el.style, { position: 'fixed', zIndex: '200', pointerEvents: 'none', overflow: 'hidden', borderStyle: 'solid', borderColor: 'transparent', color: cs.color, whiteSpace: field instanceof HTMLTextAreaElement ? 'pre-wrap' : 'pre', overflowWrap: 'break-word' })
    this.el.setAttribute('aria-hidden', 'true'); this.el.dataset.voiceMirror = ''
    document.body.append(this.el)
    field.style.color = 'transparent'; field.style.caretColor = 'transparent'; field.placeholder = ''
    const place = () => {
      const r = field.getBoundingClientRect()
      Object.assign(this.el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
      this.el.scrollTop = field.scrollTop
      if (field instanceof HTMLInputElement) this.el.scrollLeft = this.el.scrollWidth
      this.raf = requestAnimationFrame(place)
    }
    place()
  }
  draw(head: string, settled: string, live: string, after: string) {
    const said = [settled, live].filter(Boolean).join(' '), whole = said ? join(head, said) : head
    const cut = whole.length - (live ? live.length : 0)
    const span = (t: string, cls = '') => { const s = document.createElement('span'); s.textContent = t; if (cls) s.className = cls; return s }
    this.el.replaceChildren(span(whole.slice(0, cut)), span(whole.slice(cut), 'voice-live'), span('', 'voice-caret'), span(after))
    if (!whole && !after) this.el.append(span(tr('ui.voice.speak'), 'voice-hint'))
  }
  remove() { cancelAnimationFrame(this.raf); this.el.remove(); this.field.style.color = this.color; this.field.style.caretColor = this.caret; this.field.placeholder = this.hint }
}

/** The microphone: still, recording (the accent, bars that move with the voice), or the reason it cannot. */
export function MicButton({ field, size = 28 }: { field: RefObject<Field | null> | (() => Field | null); size?: number }) {
  const v = useVoice(), el = typeof field === 'function' ? field() : field.current
  const mine = !!el && v.field === el, rec = mine && (v.phase === 'rec' || v.phase === 'starting'), err = mine && v.phase === 'error'
  return <span className="relative inline-flex shrink-0 items-center gap-1">
    {rec && <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => void switchLang(v.lang === 'ru' ? 'en' : 'ru')} title={tr('ui.voice.dictation_language')}
      className="h-5 rounded-md px-1.5 text-[11px] font-medium uppercase text-zinc-300 ring-[0.5px] ring-white/15 hover:bg-white/10">{v.lang}</button>}
    <button type="button" data-voice-mic aria-label={rec ? tr('ui.voice.stop_dictation') : tr('ui.voice.dictate')} title={rec ? tr('ui.voice.stop_esc_cancels') : tr('ui.voice.dictate')} aria-pressed={rec}
      onMouseDown={e => e.preventDefault()} onClick={() => { const f = typeof field === 'function' ? field() : field.current; if (f) toggle(f) }}
      className={`grid place-items-center rounded-full transition-colors ${rec ? 'bg-violet-600 text-white' : err ? 'text-zinc-400' : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-100'}`}
      style={{ width: size, height: size, boxShadow: rec ? `0 0 0 ${2 + v.level * 6}px rgb(139 92 246 / ${0.18 + v.level * 0.25})` : undefined }}>
      {rec ? <Bars level={v.phase === 'rec' ? v.level : 0} /> : err ? <MicOff size={15} /> : <Mic size={15} />}
    </button>
    {err && <span role="status" className="popover anim-pop absolute bottom-full right-0 mb-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 shadow-xl ring-[0.5px] ring-white/15">{v.error}</span>}
  </span>
}

function Bars({ level }: { level: number }) {
  const [t, setT] = useState(0)
  useEffect(() => { const i = setInterval(() => setT(x => x + 1), 90); return () => clearInterval(i) }, [])
  return <span className="flex h-3.5 items-center gap-0.5">{[0.55, 1, 0.75, 0.4].map((k, i) => {
    const h = 3 + Math.max(0.15, level * k * (0.7 + 0.3 * Math.sin(t + i * 1.7))) * 11
    return <span key={i} className="w-[2px] rounded-full bg-white transition-[height] duration-75" style={{ height: h }} />
  })}</span>
}

/** Every other text field gets the microphone at its right edge while it has the focus. Fields with their own say data-voice="own",
 *  a search says data-voice="off": a word or two is quicker typed. */
export function VoiceAnywhere() {
  const v = useVoice()
  const [field, setField] = useState<Field | null>(null)
  const [box, setBox] = useState<DOMRect | null>(null)
  useEffect(() => {
    const on = (e: FocusEvent) => { const t = e.target; setField(dictable(t) && !t.closest('[data-voice]') ? t : null) }
    const off = (e: FocusEvent) => { if (!(e.relatedTarget instanceof Element && e.relatedTarget.closest('[data-voice-mic]'))) setField(f => (f === e.target && state.field !== f ? null : f)) }
    document.addEventListener('focusin', on); document.addEventListener('focusout', off)
    return () => { document.removeEventListener('focusin', on); document.removeEventListener('focusout', off) }
  }, [])
  const shown = v.field && !v.field.closest('[data-voice]') ? v.field : field
  useLayoutEffect(() => {
    if (!shown) return
    let raf = 0
    const place = () => { if (!shown.isConnected) { setField(null); return } const r = shown.getBoundingClientRect(); setBox(b => b && b.top === r.top && b.left === r.left && b.width === r.width && b.height === r.height ? b : r); raf = requestAnimationFrame(place) }
    place()
    return () => cancelAnimationFrame(raf)
  }, [shown])
  if (!shown || !box || box.width < 120) return null
  const tall = shown instanceof HTMLTextAreaElement && box.height > 40, size = Math.min(24, box.height - 8)
  return <div className="fixed z-[210]" style={{ right: innerWidth - box.right + 6, top: tall ? box.bottom - size - 6 : box.top + (box.height - size) / 2 }}>
    <MicButton field={() => shown} size={size} />
  </div>
}
