/**
 * A small burst of emoji from the «Принять» button, a bit of joy for accepting:
 * four kinds, after canvas-confetti, Telegram's reaction and a reactions stream, taken in turn.
 * The project's agents' emoji are mixed into a festive set. Plays on top of everything, never blocks a click,
 * and not at all when the system asks for less motion.
 */

const BASE = ['🎉', '✨', '💜', '⭐', '🔥', '👍', '🥳']
export const KINDS = ['telegram', 'confetti', 'fountain', 'bubbles'] as const
type Kind = typeof KINDS[number]

/** n emoji: every third one an agent's, the rest from the festive set */
export function mix(agents: string[], n: number, pick = (l: string[]) => l[Math.floor(Math.random() * l.length)]): string[] {
  return Array.from({ length: n }, (_, i) => agents.length && i % 3 === 0 ? agents[i / 3 % agents.length] : pick(BASE))
}

// the kinds go round, from a random one, so two acceptances in a row never look the same
let turn = Math.floor(Math.random() * KINDS.length)
export const nextKind = (): Kind => KINDS[turn++ % KINDS.length]

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
// near the top of the screen the burst flies lower, so nothing is cut off by the edge
let low = 1
const tf = (x: number, y: number, r = 0, s = 1, sx = 1) => `translate(-50%, -50%) translate(${x}px, ${y * low}px) rotate(${r}deg) scale(${s * sx}, ${s})`

function particle(x0: number, y0: number, text: string, size: number, frames: Keyframe[], opts: KeyframeAnimationOptions) {
  const p = document.createElement('span')
  p.textContent = text
  p.setAttribute('aria-hidden', '')
  Object.assign(p.style, { position: 'fixed', left: `${x0}px`, top: `${y0}px`, fontSize: `${size}px`, lineHeight: '1', pointerEvents: 'none', zIndex: '1000', willChange: 'transform, opacity' })
  document.body.append(p)
  p.animate(frames, { fill: 'both', ...opts }).onfinish = () => p.remove()
}

const PLAY: Record<Kind, (x0: number, y0: number, agents: string[]) => void> = {
  // one agent's emoji jumps up big with a spring, then small ones burst around it
  telegram(x0, y0, agents) {
    const hero = agents.length ? agents[Math.floor(Math.random() * agents.length)] : '🎉', hy = -70
    particle(x0, y0, hero, 44, [
      { transform: tf(0, 0, 0, .2), opacity: 0 }, { transform: tf(0, hy, -8, 1.25), opacity: 1, offset: .25 }, { transform: tf(0, hy, 6, .92), offset: .38 },
      { transform: tf(0, hy, -3, 1.05), offset: .5 }, { transform: tf(0, hy, 0, 1), opacity: 1, offset: .75 }, { transform: tf(0, hy - 14, 0, .6), opacity: 0 },
    ], { duration: 1100, easing: 'ease-out' })
    mix(agents, 14).forEach((e, i) => {
      const a = i / 14 * 2 * Math.PI + rnd(-.2, .2), d = rnd(55, 95), dx = Math.cos(a) * d, dy = Math.sin(a) * d
      particle(x0, y0 + hy * low, e, rnd(13, 19), [
        { transform: tf(0, 0, 0, .2), opacity: 0 }, { transform: tf(dx * .25, dy * .25, 0, .8), opacity: 1, offset: .15 },
        { transform: tf(dx, dy, rnd(-60, 60), 1), opacity: 1, offset: .65 }, { transform: tf(dx * 1.08, dy + 22, rnd(-90, 90), .7), opacity: 0 },
      ], { duration: rnd(750, 900), delay: 260, easing: 'cubic-bezier(.2,.7,.3,1)' })
    })
  },
  // canvas-confetti's physics: thrown up in a cone, the air slows it, gravity takes over, it flutters and fades
  confetti(x0, y0, agents) {
    for (const e of mix(agents, 22)) {
      const a = (-90 + rnd(-45, 45)) * Math.PI / 180, ticks = Math.round(rnd(60, 80)), spin = rnd(-6, 6), frames: Keyframe[] = []
      let v = rnd(15, 23), x = 0, y = 0, wob = rnd(0, 6.28), r = rnd(-20, 20)
      for (let t = 0; t <= ticks; t++) {
        if (t % 2 === 0) { const f = t / ticks; frames.push({ transform: tf(x, y, r, f < .08 ? .4 + f * 7.5 : 1, Math.abs(Math.cos(wob)) * .6 + .4), opacity: f < .65 ? 1 : 1 - (f - .65) / .35 }) }
        x += Math.cos(a) * v; y += Math.sin(a) * v + 1.6; v *= .92; wob += .12; r += spin
      }
      particle(x0, y0, e, rnd(16, 24), frames, { duration: ticks * 1000 / 60, easing: 'linear', delay: rnd(0, 60) })
    }
  },
  // a fountain: thrown up, falls back on a plain arc, spinning
  fountain(x0, y0, agents) {
    for (const e of mix(agents, 18)) {
      const a = (-90 + rnd(-55, 55)) * Math.PI / 180, v = rnd(260, 460), T = rnd(.9, 1.25), spin = rnd(-270, 270)
      const frames = Array.from({ length: 13 }, (_, k) => { const f = k / 12, t = T * f
        return { transform: tf(Math.cos(a) * v * t, Math.sin(a) * v * t + 450 * t * t, spin * f, Math.min(1, .3 + f * 4)), opacity: f < .6 ? 1 : 1 - (f - .6) / .4 } })
      particle(x0, y0, e, rnd(14, 26), frames, { duration: T * 1000, delay: rnd(0, 90), easing: 'linear' })
    }
  },
  // bubbles: one after another they float up swaying, like a stream of reactions
  bubbles(x0, y0, agents) {
    mix(agents, 12).forEach((e, i) => {
      const h = rnd(140, 220), w = rnd(10, 26), ph = rnd(0, 6.28), dx = rnd(-30, 30), T = rnd(1.1, 1.5)
      const frames = Array.from({ length: 17 }, (_, k) => { const f = k / 16, sway = Math.sin(ph + f * 9)
        return { transform: tf(dx * f + sway * w * f, -h * (1 - (1 - f) ** 2), sway * 18, f < .15 ? f / .15 : 1), opacity: f < .7 ? 1 : 1 - (f - .7) / .3 } })
      particle(x0, y0, e, rnd(14, 26), frames, { duration: T * 1000, delay: i * 45, easing: 'linear' })
    })
  },
}

export function salute(from: HTMLElement, agents: string[]) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const r = from.getBoundingClientRect()
  low = Math.min(1, Math.max(.4, (r.top - 12) / 200))
  from.animate([{ transform: 'scale(1)' }, { transform: 'scale(.9)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'ease-out' })
  PLAY[nextKind()](r.left + r.width / 2, r.top + r.height / 2, agents)
}
