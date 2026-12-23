import { useEffect, useRef } from 'react'
import { useWin } from './windows'

type Fn = (now: number) => void
interface Loop {
  fns: Set<Fn>
  id: number
}
const loops = new Map<Window, Loop>()

/** One shared animation loop per window, so a covered window doesn't freeze the other. Stops when nothing is mounted. */
export function useFrame(fn: Fn) {
  const ref = useRef(fn)
  ref.current = fn
  const win = useWin()
  useEffect(() => {
    const f: Fn = (t) => ref.current(t)
    let l = loops.get(win)
    if (!l) loops.set(win, (l = { fns: new Set(), id: 0 }))
    const loop = l
    const tick = (t: number) => {
      for (const g of loop.fns) g(t)
      loop.id = loop.fns.size ? win.requestAnimationFrame(tick) : 0
    }
    loop.fns.add(f)
    if (!loop.id) loop.id = win.requestAnimationFrame(tick)
    return () => {
      loop.fns.delete(f)
      if (!loop.fns.size) {
        win.cancelAnimationFrame(loop.id)
        loops.delete(win)
      }
    }
  }, [win])
}

/** Keeps a canvas's pixel size matched to its box. Returns a live size object. */
export function useCanvas() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const size = useRef({ w: 0, h: 0, dpr: 1, rev: 0 })
  const win = useWin()
  useEffect(() => {
    const c = canvas.current!
    const fit = () => {
      const r = c.getBoundingClientRect()
      const dpr = Math.min(2, win.devicePixelRatio || 1)
      const w = Math.round(r.width * dpr)
      const h = Math.round(r.height * dpr)
      if (w === size.current.w && h === size.current.h) return
      c.width = w
      c.height = h
      size.current = { w, h, dpr, rev: size.current.rev + 1 }
    }
    fit()
    const o = new win.ResizeObserver(fit)
    o.observe(c)
    return () => o.disconnect()
  }, [win])
  return { canvas, size }
}
