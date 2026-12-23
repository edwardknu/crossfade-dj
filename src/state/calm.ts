/**
 * Redrawing at a calm pace. A linked iPad sends far more small movements a second than a screen can show, and
 * redrawing for each one made the computer lag. Changes made inside calmly() reach the sound at once, but the
 * interface redraws for them at most once a frame.
 */
const FRAME = 16
let depth = 0
let timer: ReturnType<typeof setTimeout> | undefined
let last = -Infinity
const views = new Set<() => void>()

export function calmly<T>(f: () => T): T {
  depth++
  try {
    return f()
  } finally {
    depth--
  }
}
function draw() {
  clearTimeout(timer)
  timer = undefined
  last = performance.now()
  for (const v of [...views]) v()
}
/** Call after every change. */
export function changed() {
  const rest = FRAME - (performance.now() - last)
  // Browsers slow down timers in covered windows, so an overdue redraw doesn't wait for its timer.
  if (!depth || rest <= 0) return draw()
  timer ??= setTimeout(draw, rest)
}
export const watch = (v: () => void) => {
  views.add(v)
  return () => void views.delete(v)
}
