import { FALLBACK, locale, tr } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { hopSeconds } from './favicon'
import { LogoMark } from './Logo'
import en from './promo/en/boxes.json'
import ru from './promo/ru/boxes.json'
import './promo.css'

/** The real screens, shot by e2e/shoot-promo.ts: run it again when the interface changes. A language without its own sees the English ones. */
const shots = import.meta.glob<string>('./promo/*/*.webp', { eager: true, query: '?url', import: 'default' })
const BOXES: Record<string, typeof en> = { en, ru }
const spoken = () => locale() in BOXES ? locale() : FALLBACK
const src = (name: string) => shots[`./promo/${spoken()}/${name}.webp`]
/** The onboarding asks for the screens at its start, so on a slow line they are here when the promo plays. */
export const fetchPromo = () => { for (const [path, url] of Object.entries(shots)) if (path.startsWith(`./promo/${spoken()}/`)) new Image().src = url }
const FRAMES = ['s1', 's2', 's3', 's4', 's5', 's-edit', 'task-0', 'task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'board-work', 'board-check', 'board-release', 'board-done']
const CARDS = ['card-new', 'card-work', 'card-check', 'card-release', 'card-done'] as const
const MANY = 60, MOST = 99   // the tasks that fly into the mark at the end, and the count it stops on
const W = 1440, H = 900   // the stage and the screens on it, in CSS pixels
type Box = { x: number; y: number; width: number; height: number }

/**
 * The promo of the cycle in the middle of the onboarding: not a video but a page that plays
 * itself, the camera going over the real interface. It ends on «Теперь ваша очередь»; with reduced motion it starts there.
 */
export function Promo({ onNext, onBack, onExit }: { onNext: () => void; onBack: () => void; onExit?: () => void }) {
  const root = useRef<HTMLDivElement>(null), [working, setWorking] = useState(0)
  useEffect(() => {
    const el = root.current!, stop = new AbortController()
    const fit = () => {
      const k = Math.min(innerWidth / W, innerHeight / H)
      el.style.setProperty('--k', String(k))
    }
    fit(); addEventListener('resize', fit, { signal: stop.signal })
    void film(el, stop.signal, setWorking).catch(e => { if (!stop.signal.aborted) throw e })
    return () => stop.abort()
  }, [])
  return (
    <div ref={root} className="promo" role="region" aria-label={tr('ui.promo.how_a_cycle_works')}>
      <div className="film">
        <section className="scene" data-scene="open"><div className="center">
          <div className="brand rise"><LogoMark /><span className="hand">MetaFrame</span></div>
          <div className="big rise grad">{tr('ui.promo.a_team')}<br />{tr('ui.promo.that_never_sleeps')}</div>
        </div></section>
        <section className="scene" data-scene="hero">
          <div className="head"><div className="brand rise"><LogoMark /><span className="hand">MetaFrame</span></div><div className="sub rise">{tr('ui.promo.you_write_the_task_agents')}</div></div>
          <div className="slab"><img src={src('board')} alt="" /></div>
        </section>
        <section className="scene" data-scene="shots">
          <div className="cam">
            {FRAMES.map(n => <img key={n} src={src(n)} data-k={n} alt="" />)}
            {['task-2', 'task-4'].map(n => <img key={n} src={src(n)} className="type" data-type={n} alt="" />)}
            <div className="caret" /><div className="tap" />
            <div className="fly">{CARDS.map(n => <img key={n} src={src(n)} data-card={n} alt="" />)}</div>
            <div className="ring" />
          </div>
          <div className="veil" />
        </section>
        <section className="scene" data-scene="many">
          {Array.from({ length: MANY }, (_, i) => <img key={i} src={src(i ? `many-${i % 12}` : 'card-done')} className="task" alt="" />)}
        </section>
        <section className="scene" data-scene="turn"><div className="center">
          <div className="spot" />
          <h1 className="big rise grad">{tr('ui.promo.now_it_is_your_turn')}</h1>
          <div className="rise"><button type="button" className="cta" onClick={onNext}>{tr('ui.promo.create_the_first_task')}</button></div>
        </div></section>
        <div className="lockup"><div className="mark"><LogoMark count={working} /></div><span className="hand">MetaFrame<small>Task Factory</small></span></div>
        <div className="cap out"><span className="eyebrow" /><span className="mid grad" /></div>
      </div>
      <button type="button" className="way back" onClick={onBack}>{tr('ui.new_cycle.back')}</button>
      <button type="button" className="way skip" onClick={onNext}>{tr('ui.onboarding.skip')}</button>
      {onExit && <button type="button" className="way exit" onClick={onExit}>{tr('ui.account.sign_out')}</button>}
    </div>
  )
}

/** The whole film, shot by shot. It drives the classes itself: nothing here re-renders while it plays. */
async function film(el: HTMLElement, signal: AbortSignal, setWorking: (n: number) => void) {
  const boxes = BOXES[spoken()]
  const $ = (s: string) => el.querySelector<HTMLElement>(s)!, $$ = (s: string) => [...el.querySelectorAll<HTMLElement>(s)]
  const wait = (ms: number) => new Promise<void>((ok, no) => {
    const t = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(t); no(signal.reason) }, { once: true })
  })
  const later = (ms: number, f: () => void) => void wait(ms).then(f, () => {})
  const show = (id: string) => { el.dataset.at = id; $$('.scene').forEach(s => s.classList.toggle('on', s.dataset.scene === id)) }
  const rise = (id: string, gap: number) => $$(`[data-scene=${id}] .rise`).forEach((e, i) => later(150 + i * gap, () => e.classList.add('go')))
  const cameraEl = $('.cam'), ringEl = $('.ring'), capEl = $('.cap'), fly = $('.fly'), caret = $('.caret'), lockup = $('.lockup')
  const frame = (k: string, now = false) => $$('.cam img[data-k]').forEach(i => { i.classList.toggle('now', now); i.classList.toggle('on', i.dataset.k === k) })
  // the task itself: one card that goes from column to column, the boards under it have an empty place for it
  const card = (k?: typeof CARDS[number]) => {
    fly.classList.toggle('on', !!k); if (!k) return
    const b = k === 'card-new' ? boxes.dialog : boxes[k]; Object.assign(fly.style, { transform: `translate(${b.x}px, ${b.y}px)`, width: `${b.width}px`, height: `${b.height}px` })
    $$('.fly img').forEach(i => i.classList.toggle('on', i.dataset.card === k))
  }
  // the camera centres a point of the screen at scale s, never past its edges, so no empty corner shows
  const cam = (cx: number, cy: number, s: number, y0 = 430) => {
    const x = Math.min(0, Math.max(W - W * s, W / 2 - cx * s)), y = Math.min(0, Math.max(H - H * s, y0 - cy * s))
    cameraEl.style.transform = `translate(${x}px, ${y}px) scale(${s})`
  }
  const closeUp = (b: Box, s: number, y0?: number) => cam(b.x + b.width / 2, b.y + b.height / 2, s, y0)
  // a cut: the screen dips out, is reframed while hidden and comes back; nothing slides past mid-change
  const cut = async (k: string) => {
    cameraEl.style.transition = 'opacity .45s var(--ease)'; cameraEl.style.opacity = '0'; await wait(480)
    cameraEl.classList.add('still'); frame(k); card(); cam(W / 2, H / 2, 1); settle(); cameraEl.classList.remove('still'); cameraEl.style.transition = ''; cameraEl.style.opacity = '1'; await wait(500)
  }
  // the ring lights up in place once the camera has settled, it never flies across the screen
  const ring = (b: Box, tone = '') => {
    ringEl.style.transition = 'none'; ringEl.className = `ring ${tone}`
    Object.assign(ringEl.style, { left: `${b.x - 5}px`, top: `${b.y - 5}px`, width: `${b.width + 10}px`, height: `${b.height + 10}px` })
    later(1500, () => { ringEl.style.transition = ''; ringEl.classList.add('on') })
  }
  const settle = () => void cameraEl.offsetWidth   // what was changed at once is taken in now, so the next change starts from it
  const unring = () => ringEl.classList.remove('on')
  const cap = (eyebrow: string, line: string) => {
    capEl.classList.add('out')
    later(450, () => { capEl.children[0].textContent = eyebrow; capEl.children[1].textContent = line; capEl.classList.remove('out') })
  }
  // a field is filled in letter by letter: the filled screen is uncovered up to the letter, the caret goes before it
  const type = async (k: string, b: Box & { letters: number[] }, ms: number) => {
    const img = $(`[data-type=${k}]`)
    Object.assign(caret.style, { top: `${b.y + (b.height > 40 ? 11 : 5)}px`, height: `${b.height > 40 ? 15 : 19}px` })
    for (const [i, x] of b.letters.entries()) {
      img.style.clipPath = `inset(${b.y}px ${W - x}px ${H - b.y - 34}px ${b.x}px)`; caret.style.transform = `translateX(${x + 1}px)`
      await wait(ms * (i % 7 === 3 ? 1.9 : i % 3 ? .8 : 1.1))   // a hand is never even
    }
  }
  // the task goes to its next step: the card lifts and glides over, the camera goes with it in the same breath
  const go = async (step: 'work' | 'check' | 'release' | 'done', eyebrow: string, line: string, tone?: string) => {
    const k = `card-${step}` as const
    unring(); cap(eyebrow, line); await wait(250); frame(`board-${step}`); card(k); closeUp(boxes[k], 1.8, 360)
    if (step !== 'work') fly.animate({ scale: ['1', '1.05', '1'] }, { duration: 1700, easing: 'ease-in-out' })
    ring(boxes[k], tone); await wait(3300)
  }
  // the mark hops quicker as more agents work: the running animation is sped up, a new duration would make it jump
  const count = (n: number) => { setWorking(n); lockup.getAnimations({ subtree: true }).forEach(a => { if ((a as CSSAnimation).animationName === 'logo-hop') a.playbackRate = hopSeconds(1) / hopSeconds(n) }) }
  // many agents at once: the tasks fall into the mark, each one counts, quicker and quicker
  const many = async () => {
    const at = fly.getBoundingClientRect(), film = $('.film').getBoundingClientRect(), k = film.width / W
    const from = { x: (at.x + at.width / 2 - film.x) / k - W / 2, y: (at.y + at.height / 2 - film.y) / k - H / 2, s: at.width / k / 340 }
    unring(); capEl.classList.add('out'); show('many'); card()
    cameraEl.style.transform = `translate(${W * .2}px, ${H * .2}px) scale(.6)`   // the board falls back into the dark
    let end = 0
    $$('.task').forEach((img, i) => {
      // the first is the card just seen, from where it lay; the others come from all round, by the golden angle
      const t = i / (MANY - 1), turn = i * 2.39996, far = 1050, big = i ? .8 + (i * 7 % 5) * .14 : from.s
      const x = i ? Math.cos(turn) * far : from.x, y = i ? Math.sin(turn) * far * .8 : from.y
      const delay = i ? 450 + 3900 * Math.pow(t, .62) : 0, duration = i ? 1900 - 800 * t : 1300
      const mid = { x: x * .52 - y * .16, y: y * .52 + x * .16 }, tilt = i ? (i * 5 % 9 - 4) * 3 : 0
      img.animate([
        { transform: `translate(${x}px, ${y}px) rotate(${tilt}deg) scale(${big})`, opacity: i ? 0 : 1 },
        { opacity: 1, offset: .15 },
        { transform: `translate(${mid.x}px, ${mid.y}px) rotate(${tilt / 2}deg) scale(${big * .72})`, opacity: 1, offset: .55 },
        { transform: 'translate(0, 0) scale(.12)', opacity: .9, offset: .97 }, { transform: 'translate(0, 0) scale(.1)', opacity: 0 },
      ], { duration, delay, easing: 'cubic-bezier(.5,0,.75,.6)', fill: i ? 'both' : 'forwards' })
      later(delay + duration * .95, () => { count(i ? Math.max(1, Math.round(1 + (MOST - 1) * Math.pow(t, 1.7))) : 1); lockup.style.setProperty('--full', String(t)) })
      end = Math.max(end, delay + duration)
    })
    await wait(1000); lockup.classList.add('in')
    await wait(end - 750)
    lockup.classList.add('word'); await wait(2700)   // the mark steps aside and the name comes out of it
  }
  // the name goes up to its place over the last words
  const turn = async (still = false) => {
    const spot = $('.spot'), s = spot.offsetHeight / lockup.offsetHeight
    lockup.classList.add('in', 'word'); lockup.style.transform = `translateY(${spot.offsetTop + spot.offsetHeight / 2 - H / 2}px) scale(${s})`
    if (!still) await wait(700)
    show('turn'); rise('turn', 450); await wait(1500)
    const cta = $('.cta'); cta.classList.add('go'); cta.focus({ preventScroll: true })
  }

  // a second start (StrictMode, hot reload) begins from a clean stage
  $$('.go').forEach(e => e.classList.remove('go')); $('.slab').className = 'slab'; unring(); capEl.classList.add('out')
  cameraEl.style.transition = ''; cameraEl.style.opacity = '1'; card(); lockup.className = 'lockup'; lockup.removeAttribute('style'); setWorking(0)
  $$('.type').forEach(e => { e.style.clipPath = '' }); caret.classList.remove('on'); $$('.task').forEach(e => e.getAnimations().forEach(a => a.cancel()))
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return turn(true)

  // 1. cold open; the screens load behind it
  delete el.dataset.at; show('open'); rise('open', 500)
  // the promo always plays whole: it waits here for every screen and the board, asking again for one that failed, however long the line takes. One at a time: 34 screens of 3200x2000 at once are
  // ~800 MB to decode, and a weak device (or a browser drawing without a GPU) fails some of them
  const fetched = async (img: HTMLImageElement, url: string) => {
    for (let n = 0; ; n++) {
      if (n) { await wait(Math.min(1000 * 2 ** n, 4000)); img.src = url }
      if (await img.decode().then(() => true, () => false)) return
    }
  }
  const screens = async () => { for (const i of $$('img') as HTMLImageElement[]) await fetched(i, i.src) }
  await Promise.all([wait(3400), screens()])
  // 2. the board rises like a product shot
  show('hero'); rise('hero', 300); await wait(300); $('.slab').classList.add('up'); await wait(2800); $('.slab').classList.add('shine'); await wait(1800)
  // 3. the scheme, step by step, close enough to read and still whole: the five steps take 1094 of its 1440 px
  frame('s1'); cam(W / 2, H / 2, 1); show('shots'); cap(tr('shared.pm_tools.cycle'), tr('ui.promo.built_from_your_steps')); await wait(1000)
  cam(829, 470, 1.15, 440)
  for (const k of ['s2', 's3', 's4', 's5']) { await wait(700); frame(k) }
  await wait(1500)
  frame('s-edit'); await wait(500); cam(612, 560, 1.8, 440); cap(tr('ui.promo.every_step'), tr('ui.promo.its_own_agent_and_skill')); await wait(3000)
  frame('s5'); await wait(400); closeUp(boxes['node-release'], 1.9, 420); ring(boxes['node-release'], 'hot'); cap(tr('templates.promo.release'), tr('ui.promo.you_decide_where_it_matters')); await wait(3000)
  // 4. the new-task window is filled in and its button pressed
  unring(); cap(tr('shared.board.new_task'), tr('ui.promo.write_what_needs_to_be')); await cut('task-0')
  closeUp(boxes.dialog, 1.7, 380); await wait(1500)
  frame('task-1', true); caret.classList.add('on'); await type('task-2', boxes.title, 42); await wait(200)
  frame('task-3', true); await type('task-4', boxes.about, 24); await wait(250)
  frame('task-4', true); caret.classList.remove('on'); await wait(350)
  const tap = $('.tap'), b = boxes.create
  Object.assign(tap.style, { left: `${b.x + b.width / 2}px`, top: `${b.y + b.height / 2}px` })
  tap.animate([{ opacity: 0, transform: 'scale(1.6)' }, { opacity: 1, transform: 'scale(.8)', offset: .45 }, { opacity: 0, transform: 'scale(2.2)' }], { duration: 650, easing: 'ease-out' }); await wait(420)
  // 5. the window itself becomes the card: no cut, so nothing of it is left behind; the camera follows the task
  cameraEl.classList.add('still'); card('card-new'); $$('.type').forEach(e => { e.style.clipPath = '' }); frame('task-5'); settle(); cameraEl.classList.remove('still')
  await go('work', tr('ui.app.board'), tr('ui.promo.an_agent_takes_it_at'))
  await go('check', tr('templates.promo.review'), tr('ui.promo.a_second_agent_checks'))
  await go('release', tr('templates.promo.release'), tr('ui.promo.you_have_the_last_word'), 'hot')
  await go('done', tr('ui.agent_stats.done'), tr('ui.promo.you_only_accept_the_work'), 'ok')
  // 6. many at once, and the name
  await many()
  // 7. your turn
  await turn()
}
