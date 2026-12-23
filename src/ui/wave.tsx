import { useEffect, useRef, type PointerEvent } from 'react'
import { COLS, type Waveform } from '../analysis/waveform'
import { mixZones } from '../analysis/zones'
import type { DeckId } from '../engine/dsp/deckbank'
import { beatAt, beatLength, timeOfBeat } from '../engine/dsp/grid'
import { engine } from '../state/audio'
import { focusDeck, seek, setZoom, sliceInfo } from '../state/actions'
import { get, useStore } from '../state/store'
import { useCanvas, useFrame } from './raf'

/**
 * One colour per slice of sound, by what is loudest in it: bass red and orange, voices and synths yellow to
 * green, hi-hats blue. Rounded, so neighbouring columns can share a fill.
 */
const TINTS = new Map<number, string>()
export function tint(low: number, mid: number, high: number) {
  const l = low * low, m = mid * mid * 0.8, h = high * high * 1.6
  const sum = l + m + h || 1
  const hue = Math.round((l * 2 + m * 52 + h * 212) / sum / 5) * 5
  const light = Math.round((48 + 16 * ((m + h) / sum)) / 4) * 4
  const k = hue * 100 + light
  let c = TINTS.get(k)
  if (!c) TINTS.set(k, (c = `hsl(${hue} 96% ${light}%)`))
  return c
}
export const DECK_COLOR = ['#f2a23a', '#4db2e6']

const TILE = 512

/** Pre-rendered strips of waveform. Scrolling only copies them, so drawing stays cheap at any zoom. */
class Tiles {
  private map = new Map<number, HTMLCanvasElement>()
  private wave: Waveform | null = null
  private pps = 0
  private h = 0
  use(wave: Waveform, pps: number, h: number) {
    if (wave === this.wave && pps === this.pps && h === this.h) return
    this.map.clear()
    this.wave = wave
    this.pps = pps
    this.h = h
  }
  get(i: number): HTMLCanvasElement {
    let c = this.map.get(i)
    if (c) {
      this.map.delete(i)
      this.map.set(i, c)
      return c
    }
    if (this.map.size > 28) {
      const old = this.map.keys().next().value!
      c = this.map.get(old)!
      this.map.delete(old)
    } else c = document.createElement('canvas')
    c.width = TILE
    c.height = this.h
    this.paint(c, i)
    this.map.set(i, c)
    return c
  }
  private paint(c: HTMLCanvasElement, i: number) {
    const g = c.getContext('2d')!
    const d = this.wave!.detail
    const n = d.length / 3
    const mid = this.h / 2
    const per = COLS / this.pps
    for (let x = 0; x < TILE; x++) {
      const from = Math.floor((i * TILE + x) * per)
      const to = Math.max(from + 1, Math.floor((i * TILE + x + 1) * per))
      const m = [0, 0, 0]
      for (let k = Math.max(0, from); k < to && k < n; k++) for (let b = 0; b < 3; b++) if (d[k * 3 + b] > m[b]) m[b] = d[k * 3 + b]
      const top = Math.max(m[0], m[1] * 0.86, m[2] * 0.7)
      if (top <= 2) continue
      const h = Math.max(1, (top / 255) * (mid - 2))
      g.fillStyle = tint(m[0], m[1], m[2])
      g.fillRect(x, mid - h, 1, h * 2)
    }
  }
}

/** `up`: drawn as a column, with what comes next at the top. */
export function ScrollWave({ d, up = false }: { d: DeckId; up?: boolean }) {
  const { canvas, size } = useCanvas()
  const tiles = useRef(new Tiles())
  const wave = useStore((s) => s.decks[d].wave)
  const loading = useStore((s) => s.decks[d].loading)
  const track = useStore((s) => s.decks[d].track)
  const grab = useRef<{ id: number; x: number } | null>(null)
  const pinch = useRef(new Map<number, number>())

  useFrame(() => {
    const c = canvas.current
    const { dpr } = size.current
    const [w, h] = up ? [size.current.h, size.current.w] : [size.current.w, size.current.h]
    if (!c || !w || !h) return
    const g = c.getContext('2d')!
    // Everything below is drawn left to right; a column is the same picture turned.
    if (up) g.setTransform(0, -1, 1, 0, 0, w)
    else g.setTransform(1, 0, 0, 1, 0, 0)
    const text = (t: string, x: number, y: number) => {
      if (!up) return g.fillText(t, x, y)
      g.save()
      g.setTransform(1, 0, 0, 1, y - 8 * dpr, w - x - 3 * dpr)
      g.fillText(t, 0, 0)
      g.restore()
    }
    g.fillStyle = '#050505'
    g.fillRect(0, 0, w, h)
    const s = get()
    const k = s.decks[d]
    if (!k.track || !engine) return
    const st = engine.status[d]
    const pos = engine.position(d)
    const tempo = st.tempo || 1
    const native = Math.round(s.zoom * dpr)
    // Stretch by tempo so equal distances on both decks mean equal time, and matched beats line up.
    const pps = native / tempo
    const cx = Math.round(w / 2)
    const X = (t: number) => cx + (t - pos) * pps
    const t0 = pos - cx / pps
    const t1 = pos + (w - cx) / pps

    if (k.loopEnd > k.loopStart || !Number.isNaN(st.slipPos)) {
      const held = !Number.isNaN(st.slipPos) && st.loopOn
      const [a, b] = held ? [st.loopStart, st.loopEnd] : [k.loopStart, k.loopEnd]
      g.fillStyle = k.loopOn || held ? 'rgba(20,150,255,.38)' : 'rgba(120,170,220,.12)'
      g.fillRect(X(a), 0, (b - a) * pps, h)
    }
    if (k.loopIn !== null) {
      g.fillStyle = 'rgba(20,150,255,.25)'
      g.fillRect(X(k.loopIn), 0, X(pos) - X(k.loopIn), h)
    }

    if (k.wave) {
      tiles.current.use(k.wave, native, h)
      const span = TILE / native
      for (let i = Math.max(0, Math.floor(t0 / span)); i <= t1 / span && i * span < k.wave.duration; i++) {
        const x = Math.round(X(i * span))
        g.drawImage(tiles.current.get(i), x, 0, Math.round(X((i + 1) * span)) - x, h)
      }
    }

    const grid = k.track.grid
    if (grid) {
      const bp = beatLength(grid) * pps
      const step = bp < 7 * dpr ? 4 : 1
      const first = Math.ceil(beatAt(grid, Math.max(0, t0)) / step) * step
      const last = beatAt(grid, Math.min(k.track.duration, t1))
      for (let b = first; b <= last; b += step) {
        const x = Math.round(X(timeOfBeat(grid, b)))
        const bar = ((b % 4) + 4) % 4 === 0
        // White for each beat, with a red mark on the first of every bar
        g.fillStyle = bar ? 'rgba(255,255,255,.72)' : 'rgba(255,255,255,.26)'
        g.fillRect(x, 0, dpr, h)
        if (!bar) continue
        g.fillStyle = '#ff2a2a'
        g.fillRect(x - dpr, 0, 3 * dpr, 4 * dpr)
        g.fillRect(x - dpr, h - 4 * dpr, 3 * dpr, 4 * dpr)
        if (bp * 4 > 60 * dpr) {
          g.fillStyle = 'rgba(255,255,255,.6)'
          g.font = `${9 * dpr}px "Archivo Variable"`
          text(String(Math.floor(b / 4) + 1), x + 4 * dpr, h - 3 * dpr)
        }
      }
    }

    if (k.padMode === 'slicer' || k.padMode === 'sliceloop') {
      const sl = sliceInfo(d)
      if (sl) {
        g.font = `600 ${10 * dpr}px "Archivo Variable"`
        for (let i = 0; i < 8; i++) {
          const x = X(sl.start + i * sl.len)
          g.fillStyle = k.held.includes(i) ? 'rgba(40,220,110,.42)' : i % 2 ? 'rgba(40,220,110,.07)' : 'rgba(40,220,110,.17)'
          g.fillRect(x, 0, sl.len * pps, h)
          g.fillStyle = '#3ce07e'
          text(String(i + 1), x + 4 * dpr, 24 * dpr)
        }
      }
    }

    const flag = (t: number, color: string, name: string) => {
      const x = Math.round(X(t))
      if (x < -40 * dpr || x > w + 5) return
      g.fillStyle = color
      g.fillRect(x, 0, 2 * dpr, h)
      g.font = `700 ${10 * dpr}px "Archivo Variable"`
      const tw = g.measureText(name).width + 7 * dpr
      if (up) g.fillRect(x, 0, 13 * dpr, Math.min(h, tw + 6 * dpr))
      else g.fillRect(x, 0, tw, 13 * dpr)
      g.fillStyle = '#0c0d0e'
      text(name, x + (up ? 1 : 4) * dpr, (up ? 12 : 10) * dpr)
    }
    k.track.hotCues.forEach((q, i) => q && flag(q.pos, q.color, q.name || String(i + 1)))
    if (k.track.cue >= t0 && k.track.cue <= t1) {
      const x = X(k.track.cue)
      g.fillStyle = '#f2a23a'
      g.beginPath()
      g.moveTo(x - 6 * dpr, h)
      g.lineTo(x + 6 * dpr, h)
      g.lineTo(x, h - 9 * dpr)
      g.fill()
    }
    if (!Number.isNaN(st.slipPos)) {
      g.fillStyle = 'rgba(255,255,255,.55)'
      const x = Math.round(X(engine.position(d, true)))
      for (let y = 0; y < h; y += 6 * dpr) g.fillRect(x, y, dpr, 3 * dpr)
    }
    // White while playing or waiting on the cue point, red when stopped anywhere else
    const waiting = !k.playing && Math.abs(pos - k.track.cue) > 0.02
    g.fillStyle = waiting ? '#ff2a2a' : '#fff'
    g.fillRect(cx - dpr, 0, 2 * dpr, h)
    if (grid) {
      const b = beatAt(grid, pos) + 1e-3
      const n = `${Math.floor(b / 4) + 1}.${(((Math.floor(b) % 4) + 4) % 4) + 1}`
      g.font = `650 ${10.5 * dpr}px "Archivo Variable"`
      const label = up ? n : n + ' Bars'
      const tw = g.measureText(label).width
      if (!up) {
        g.fillStyle = 'rgba(0,0,0,.62)'
        g.fillRect(cx - tw - 12 * dpr, 0, tw + 10 * dpr, 14 * dpr)
      }
      g.fillStyle = '#1eb0ff'
      if (up) {
        g.fillStyle = 'rgba(0,0,0,.72)'
        g.fillRect(cx - 17 * dpr, 0, 15 * dpr, tw + 6 * dpr)
        g.fillStyle = '#1eb0ff'
        text(label, cx - 16 * dpr, 11 * dpr)
      }
      else g.fillText(label, cx - tw - 7 * dpr, 11 * dpr)
    }
  })

  useEffect(() => {
    const c = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      setZoom(get().zoom * Math.exp(-e.deltaY * 0.002))
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
  }, [canvas])

  const along = (e: PointerEvent) => (up ? -e.clientY : e.clientX)
  const release = (e: PointerEvent) => {
    pinch.current.delete(e.pointerId)
    if (grab.current?.id === e.pointerId) {
      grab.current = null
      engine.send({ t: 'scratchEnd', d })
    }
  }
  return (
    <div className="wave" data-deck={d}>
      <canvas
        ref={canvas}
        aria-label={`Waveform, deck ${d ? '2' : '1'}. Drag to move through the track, scroll or pinch to zoom.`}
        onPointerDown={(e) => {
          if (e.button !== 0 || !track) return
          e.currentTarget.setPointerCapture(e.pointerId)
          focusDeck(d)
          pinch.current.set(e.pointerId, along(e))
          if (pinch.current.size === 1) {
            grab.current = { id: e.pointerId, x: along(e) }
            engine.send({ t: 'scratchStart', d })
          } else if (grab.current) {
            grab.current = null
            engine.send({ t: 'scratchEnd', d })
          }
        }}
        onPointerMove={(e) => {
          if (!pinch.current.has(e.pointerId)) return
          if (pinch.current.size === 2) {
            const xs = () => {
              const [a, b] = [...pinch.current.values()]
              return Math.max(20, Math.abs(a - b))
            }
            const before = xs()
            pinch.current.set(e.pointerId, along(e))
            setZoom((get().zoom * xs()) / before)
            return
          }
          const at = along(e)
          pinch.current.set(e.pointerId, at)
          const g = grab.current
          if (!g || g.id !== e.pointerId) return
          engine.send({ t: 'scratchMove', d, v: ((g.x - at) / get().zoom) * engine.status[d].tempo })
          g.x = at
        }}
        onPointerUp={release}
        onPointerCancel={release}
      />
      <span className="wave-tag">{d ? '2' : '1'}</span>
      {!track && <p className="wave-empty">{loading ? `Loading ${loading}` : 'No track loaded'}</p>}
      {track && !wave && <p className="wave-empty">Analysing tempo, key and waveform</p>}
    </div>
  )
}

/** Whole track at a glance. Drag to move the playhead; while playing, the jump happens on release. */
export function Overview({ d }: { d: DeckId }) {
  const { canvas, size } = useCanvas()
  const drag = useRef<{ id: number; t: number } | null>(null)
  const still = useRef<{ c: HTMLCanvasElement; key: unknown[] } | null>(null)

  const at = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (get().decks[d].track?.duration ?? 0)
  }

  useFrame(() => {
    const c = canvas.current
    const { w, h, dpr, rev } = size.current
    if (!c || !w || !engine) return
    const g = c.getContext('2d')!
    const k = get().decks[d]
    g.fillStyle = '#050505'
    g.fillRect(0, 0, w, h)
    if (!k.track) return
    const dur = k.track.duration || 1
    const wave = k.wave
    const base = h - 4 * dpr
    if (wave) {
      const key = [wave, rev]
      if (!still.current || still.current.key.some((v, i) => v !== key[i])) {
        const s = document.createElement('canvas')
        s.width = w
        s.height = h
        const q = s.getContext('2d')!
        const n = wave.overview.length / 3
        for (let x = 0; x < w; x++) {
          const i = Math.floor((x / w) * n) * 3
          const [l, m, t] = [wave.overview[i], wave.overview[i + 1], wave.overview[i + 2]]
          const y = Math.max(1, (Math.max(l, m * 0.86, t * 0.7) / 255) * (base / 2 - 1))
          q.fillStyle = tint(l, m, t)
          q.fillRect(x, base / 2 - y, 1, y * 2)
        }
        still.current = { c: s, key }
      }
      g.drawImage(still.current.c, 0, 0)
    }
    const pos = drag.current ? drag.current.t : engine.position(d)
    const X = (t: number) => (t / dur) * w
    g.fillStyle = 'rgba(12,13,14,.62)'
    g.fillRect(0, 0, X(pos), base)
    if (k.loopEnd > k.loopStart) {
      g.fillStyle = k.loopOn ? 'rgba(20,150,255,.6)' : 'rgba(120,170,220,.28)'
      g.fillRect(X(k.loopStart), 0, Math.max(2 * dpr, X(k.loopEnd) - X(k.loopStart)), base)
    }
    const z = wave && mixZones(wave, k.track.grid)
    if (z) {
      g.fillStyle = 'rgba(255,255,255,.85)'
      for (const [a, b] of [z.in, z.out]) g.fillRect(X(a), h - 2 * dpr, Math.max(2 * dpr, X(b) - X(a)), 2 * dpr)
    }
    k.track.hotCues.forEach((q, i) => {
      if (!q) return
      const x = X(q.pos)
      g.fillStyle = q.color
      g.fillRect(x, 0, 1.5 * dpr, base)
      g.fillRect(x, 0, 9 * dpr, 10 * dpr)
      g.fillStyle = '#0c0d0e'
      g.font = `750 ${8.5 * dpr}px "Archivo Variable"`
      g.fillText(String(i + 1), x + 2 * dpr, 8 * dpr)
    })
    g.fillStyle = '#ff9d1e'
    g.beginPath()
    const cueX = X(k.track.cue)
    g.moveTo(cueX - 4 * dpr, base)
    g.lineTo(cueX + 4 * dpr, base)
    g.lineTo(cueX, base - 6 * dpr)
    g.fill()
    g.fillStyle = '#fff'
    g.fillRect(X(pos) - dpr, 0, 2 * dpr, base)
  })

  const finish = (e: PointerEvent, go: boolean) => {
    if (drag.current?.id !== e.pointerId) return
    if (go) seek(d, drag.current.t)
    drag.current = null
  }
  return (
    <canvas
      ref={canvas}
      className="overview"
      aria-label={`Track overview, deck ${d ? '2' : '1'}. Drag to move the playhead.`}
      title="The white lines underneath show where this song is usually easiest to mix in and out."
      onPointerDown={(e) => {
        if (e.button !== 0 || !get().decks[d].track) return
        e.currentTarget.setPointerCapture(e.pointerId)
        focusDeck(d)
        drag.current = { id: e.pointerId, t: at(e) }
        if (!get().decks[d].playing) seek(d, drag.current.t)
      }}
      onPointerMove={(e) => {
        if (drag.current?.id !== e.pointerId) return
        drag.current.t = at(e)
        if (!get().decks[d].playing) seek(d, drag.current.t)
      }}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
    />
  )
}
