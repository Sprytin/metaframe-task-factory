import { useSyncExternalStore } from 'react'

/**
 * Detached task windows: a task sheet pulled off the right edge becomes a window that stays on screen while he moves
 * around the app. Kept in localStorage, so a reload keeps them where he left them.
 */
export interface Win { taskId: string; x: number; y: number; w: number; h: number; z?: number; grab?: { dx: number; dy: number } }
const KEY = 'floatingTasks'
let wins: Win[] = (() => { try { return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as Win[]).map(w => ({ ...w, grab: undefined })) } catch { return [] } })()
const subs = new Set<() => void>()
const emit = () => { localStorage.setItem(KEY, JSON.stringify(wins.map(w => ({ ...w, grab: undefined })))); subs.forEach(f => f()) }

export const useWindows = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => wins)
const top = () => wins.reduce((m, w) => Math.max(m, w.z ?? 0), 0)
/**
 * What the sheet already shows, handed to the window it becomes: without it the window waits a database round trip before
 * it can draw, so it appears late and jumps to the pointer, the hitch on tearing it off. Memory only.
 */
const seeds = new Map<string, unknown>()
export const takeSeed = <T,>(taskId: string) => seeds.get(taskId) as T | undefined
export function floatTask(win: Win, seed?: unknown) { if (seed) seeds.set(win.taskId, seed); const z = top() + 1; wins = wins.some(w => w.taskId === win.taskId) ? wins.map(w => w.taskId === win.taskId ? { ...win, z } : w) : [...wins, { ...win, z }]; emit() }
export function updateWin(taskId: string, patch: Partial<Win>) { wins = wins.map(w => w.taskId === taskId ? { ...w, ...patch } : w); emit() }
export function closeWin(taskId: string) { wins = wins.filter(w => w.taskId !== taskId); emit() }
// raising changes only a z-index: reordering the list would move the DOM node, which restarts its entrance animation and
// re-composites its glass, the blink on pressing a second window
export function raiseWin(taskId: string) {
  const w = wins.find(x => x.taskId === taskId), t = top()
  if (!w || (w.z ?? 0) >= t) return
  if (t > 30) { const order = [...wins].sort((a, b) => (a.z ?? 0) - (b.z ?? 0)).filter(x => x !== w); wins = wins.map(x => ({ ...x, z: x === w ? order.length + 1 : order.indexOf(x) + 1 })); emit() }  // keep below menus (z 100)
  else updateWin(taskId, { z: t + 1 })
}

/** Docking sends the task back to the right-edge sheet of its board; the board takes the request when it opens the task. */
let pendingDock: string | null = null
export function dockTask(taskId: string) {
  closeWin(taskId); pendingDock = taskId
  history.replaceState(null, '', location.pathname); location.hash = `#/task/${taskId}`
}
export function takeDock(taskId: string) { const hit = pendingDock === taskId; if (hit) pendingDock = null; return hit }

/**
 * Moves an element with the pointer by transform only (no React render per frame); calls done with the final position.
 * Carried to the right edge it lights the dock zone, and released there it docks back.
 */
const DOCK_EDGE = 48
/** The place of a window kept where its head can be reached. */
export const within = (el: HTMLElement, x: number, y: number) => ({ x: Math.min(Math.max(x, 8 - el.offsetWidth + 120), innerWidth - 120), y: Math.min(Math.max(y, 8), Math.max(8, innerHeight - el.offsetHeight - 8)) })
export function dragWindow(el: HTMLElement, startX: number, startY: number, from: { x: number; y: number }, done: (x: number, y: number) => void, dock?: () => void) {
  let x = from.x, y = from.y, raf = 0, hot = false
  const zone = (cx: number) => { const h = !!dock && cx >= innerWidth - DOCK_EDGE; if (h !== hot) { hot = h; document.body.classList.toggle('dock-hot', h) } }
  const move = (e: PointerEvent) => {
    ({ x, y } = within(el, from.x + e.clientX - startX, from.y + e.clientY - startY)); zone(e.clientX)
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; el.style.transform = `translate3d(${x}px, ${y}px, 0)` })
  }
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); cancelAnimationFrame(raf); el.style.transform = `translate3d(${x}px, ${y}px, 0)`; document.body.classList.remove('carrying', 'dock-hot')
    if (hot && dock) dock(); else done(x, y) }
  document.body.classList.add('carrying')
  addEventListener('pointermove', move); addEventListener('pointerup', up)
}
