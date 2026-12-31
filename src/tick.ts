/**
 * Every endless animation keeps the page's one clock, so those that step at the same rate (index.css, steps()) redraw the
 * window together. Left to start when each appears, ten of them at 20 steps a second add up to a full 60 redraws, and with
 * no graphics card that is a whole processor core for a tab nobody touches.
 */
export function startOneTick() {
  document.addEventListener('animationstart', e => {
    for (const a of (e.target as Element).getAnimations({ subtree: true }))
      if ((a as CSSAnimation).animationName === e.animationName && a.effect?.getTiming().iterations === Infinity) a.startTime = 0
  })
}
