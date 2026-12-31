/**
 * The browser-tab icon: the product mark, hopping like the corner one while agents work, with their count in the
 * front frame (picked «A, число в
 * логотипе»). Idle it is the still /favicon.svg. Drawn on a canvas each pose (upLayer); the ticks come from a worker, whose timers a
 * background tab does not slow to one a second, so the tab icon keeps hopping where it is mostly seen.
 */

/** A count short enough for the mark's front frame: 7, 42, then 1h…9h for hundreds and 1k, 12k for thousands. */
export function shortCount(n: number): string {
  if (n < 100) return String(n)
  if (n < 1000) return `${Math.floor(n / 100)}h`
  return `${Math.floor(n / 1000)}k`
}

/** The count in the mark's front frame (18 units wide, its middle at 18, 18), the same in the corner and in the tab: the font size by
 * the length of the text, with a clear field to the frame's edge, and the baseline that centres it. */
export function countFont(s: string): { size: number; y: number } {
  const size = [14, 11.5, 8.5][s.length - 1] ?? 8.5
  return { size, y: 18 + size / 4 }   // Gochi Hand's digits are half the font size tall
}

/** Seconds per hop of the corner mark: 1.8 for one agent, quicker as more work, never under .45. */
export function hopSeconds(n: number): number {
  return Math.max(0.45, 1.8 / (1 + 1.5 * Math.log10(Math.max(1, n))))
}

/** Chrome redraws a tab icon about every .27 s, so a hop of the corner's tenths of a second shows as random frames
 *. Here one pose a step, slower than that. */
export const STEP = 0.3

/** Which layer is up at `t` seconds with `n` agents: 0 back, 1 middle, 2 front, -1 all at rest. The layers go up in turn,
 * then a rest that shortens as more agents work, as the corner's hop quickens (hopSeconds); 12 and more hop without rest. */
export function upLayer(t: number, n: number): number {
  const rest = Math.max(0, Math.ceil(hopSeconds(n) / STEP) - 3)
  const k = Math.floor(t / STEP) % (3 + rest)
  return k < 3 ? k : -1
}

export const LIFT = -3.5   // in viewBox units: a clear 2 px at 16 px
/** favicon.svg's viewBox [x, y, size], a unit a pixel: every pose keeps over 1 clear px on each side. Less, and the tab cuts the lifted
 * layer or Chrome, scaling the icon, shows one edge as a line at the opposite one. */
export const VIEW = [-2, -3, 32] as const

function draw(c: CanvasRenderingContext2D, n: number, up: number) {
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, 32, 32)
  c.scale(32 / VIEW[2], 32 / VIEW[2]); c.translate(-VIEW[0], -VIEW[1])
  c.translate(16, 16); c.rotate(-Math.PI / 18); c.translate(-16, -16)
  const g = c.createLinearGradient(3, 3, 27, 27)
  g.addColorStop(0, '#9580ff'); g.addColorStop(1, '#b44dff')
  const dy = (layer: number) => layer === up ? LIFT : 0
  c.fillStyle = g; c.strokeStyle = g; c.lineWidth = 2
  c.globalAlpha = .7; c.beginPath(); c.roundRect(3, 3 + dy(0), 18, 18, 5); c.stroke()
  c.globalAlpha = .95; c.beginPath(); c.roundRect(6, 6 + dy(1), 18, 18, 5); c.stroke()
  c.globalAlpha = 1; const front = dy(2); c.beginPath(); c.roundRect(9, 9 + front, 18, 18, 5); c.fill()
  const s = shortCount(n), { size, y } = countFont(s)
  c.fillStyle = '#fff'; c.font = `${size}px "Gochi Hand", cursive`
  c.textAlign = 'center'; c.textBaseline = 'alphabetic'
  c.fillText(s, 18, y + front)
}

let worker: Worker | undefined, link: HTMLLinkElement | undefined, still = '', ticks = ''

/** Show `n` working agents in the tab icon; 0 puts the still mark back. */
export function setFavicon(n: number) {
  link ??= document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined
  if (!link) return
  still ||= link.href
  worker?.terminate(); worker = undefined
  if (n <= 0) { link.type = 'image/svg+xml'; link.href = still; return }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const c = canvas.getContext('2d', { willReadFrequently: true })   // kept off the GPU: reading it back from there waits for all the page draws
  if (!c) return
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const t0 = performance.now(), el = link
  let shown: number | undefined
  const frame = () => {
    const up = calm ? -1 : upLayer((performance.now() - t0) / 1000, n)
    if (up === shown) return
    shown = up; draw(c, n, up); el.type = 'image/png'; el.href = canvas.toDataURL()
  }
  frame()
  if (calm) return
  ticks ||= URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 66)'], { type: 'text/javascript' }))
  worker = new Worker(ticks)
  worker.onmessage = frame
}
