import { useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import type { DeckId } from '../engine/dsp/deckbank'
import { clamp } from '../engine/mixer'
import * as db from '../library/db'
import { engine } from '../state/audio'
import { bend, focusDeck, moveLoopPoint } from '../state/actions'
import { get, useStore } from '../state/store'
import { useCanvas, useFrame } from './raf'
import { DECK_COLOR } from './wave'

/** 33 1/3 rpm: one turn is 1.8 seconds of audio, as on a record. */
const TURN = 1.8
const TAU = Math.PI * 2
const RIM = 0.8

/**
 * What turning a wheel does. The top scratches; the outer rim (or everywhere, with Vinyl off) speeds the track up
 * or slows it down for as long as you keep turning. With a loop point picked, it moves that point instead.
 */
export function useJog(d: DeckId, canvas: RefObject<HTMLCanvasElement | null>, rim: number) {
  const touch = useRef<{ id: number; a: number; mode: 'scratch' | 'bend' | 'loop'; t: number } | null>(null)
  /** how far the wheel has been turned by hand, in radians */
  const turned = useRef(0)
  const calm = useRef<ReturnType<typeof setTimeout>>(undefined)

  const polar = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    const x = e.clientX - r.left - r.width / 2
    const y = e.clientY - r.top - r.height / 2
    return { a: Math.atan2(y, x), r: Math.hypot(x, y) / (r.width / 2) }
  }
  const release = (e: PointerEvent) => {
    if (touch.current?.id !== e.pointerId) return
    if (touch.current.mode === 'scratch') engine.send({ t: 'scratchEnd', d })
    else if (touch.current.mode === 'bend') bend(d, 0)
    touch.current = null
  }

  useEffect(() => {
    const c = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const k = get().decks[d]
      if (!k.track) return
      const dir = Math.sign(e.deltaY || e.deltaX)
      turned.current += dir * 0.06
      if (k.loopEdit) moveLoopPoint(d, dir * 0.005)
      else if (k.playing) {
        bend(d, dir * 0.03)
        clearTimeout(calm.current)
        calm.current = setTimeout(() => bend(d, 0), 90)
      } else engine.send({ t: 'seek', d, pos: Math.max(0, engine.status[d].pos + dir * (e.shiftKey || get().shift[d] ? 0.5 : 0.01)) })
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
  }, [canvas, d])

  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
      const k = get().decks[d]
      if (e.button !== 0 || touch.current) return
      const p = polar(e)
      if (p.r > 1.02) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      focusDeck(d)
      const scratch = !k.playing || (p.r < rim && k.vinyl && get().settings.jogMode === 'scratch')
      touch.current = { id: e.pointerId, a: p.a, mode: k.loopEdit ? 'loop' : scratch ? 'scratch' : 'bend', t: e.timeStamp }
      if (touch.current.mode === 'scratch' && k.track) engine.send({ t: 'scratchStart', d })
    },
    onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => {
      const t = touch.current
      if (!t || t.id !== e.pointerId) return
      const p = polar(e)
      let da = p.a - t.a
      if (da > Math.PI) da -= TAU
      if (da < -Math.PI) da += TAU
      // Near the centre a tiny movement is a huge angle; soften it.
      const k = Math.min(1, p.r / 0.25)
      turned.current += da
      const loaded = !!get().decks[d].track
      if (loaded && t.mode === 'loop') moveLoopPoint(d, ((da * k) / TAU) * TURN * 0.25)
      else if (loaded && t.mode === 'scratch') {
        // SHIFT moves through a paused track much faster.
        const fast = get().shift[d] && !get().decks[d].playing ? 12 : 1
        engine.send({ t: 'scratchMove', d, v: ((da * k) / TAU) * TURN * fast })
      } else if (loaded) {
        const dt = Math.max(4, e.timeStamp - t.t) / 1000
        bend(d, clamp((da / dt) * 0.02, -0.12, 0.12))
        clearTimeout(calm.current)
        calm.current = setTimeout(() => bend(d, 0), 80)
      }
      t.a = p.a
      t.t = e.timeStamp
    },
    onPointerUp: release,
    onPointerCancel: release,
  }
  return { touch, turned, handlers }
}

export function Jog({ d }: { d: DeckId }) {
  const { canvas, size } = useCanvas()
  const { touch, handlers } = useJog(d, canvas, RIM)
  const body = useRef<{ c: HTMLCanvasElement; rev: number; art: ImageBitmap | null } | null>(null)
  const art = useRef<ImageBitmap | null>(null)
  const track = useStore((s) => s.decks[d].track)
  const hasArt = track?.hasArt ? track.id : null
  const drawn = useRef('')

  useEffect(() => {
    let live = true
    art.current = null
    if (hasArt)
      void db.getArt(hasArt).then(async (b) => {
        const bmp = b && (await createImageBitmap(b).catch(() => null))
        if (live && bmp) art.current = bmp
      })
    return () => {
      live = false
    }
  }, [hasArt])

  useFrame(() => {
    const c = canvas.current
    const { w, rev, dpr } = size.current
    if (!c || !w || !engine) return
    const pos = engine.position(d)
    const st = engine.status[d]
    const held = touch.current?.mode ?? ''
    const dur = get().decks[d].track?.duration ?? 0
    const sig = `${pos.toFixed(3)}|${rev}|${st.loaded}|${held}|${!!art.current}|${dur}`
    if (sig === drawn.current) return
    drawn.current = sig
    const g = c.getContext('2d')!
    const R = w / 2
    if (!body.current || body.current.rev !== rev || body.current.art !== art.current) body.current = { c: paintBody(w, dpr, art.current), rev, art: art.current }
    const a = ((pos / TURN) % 1) * TAU
    g.clearRect(0, 0, w, w)
    g.save()
    g.translate(R, R)
    g.rotate(a)
    g.drawImage(body.current.c, -R, -R)
    // Position marker
    if (st.loaded) {
      g.fillStyle = DECK_COLOR[d]
      g.fillRect(-1.5 * dpr, -R * 0.76, 3 * dpr, R * 0.36)
    }
    g.restore()
    // Light stays still while the platter turns.
    const sheen = g.createConicGradient(-0.7, R, R)
    for (const [o, v] of [[0, 0.1], [0.12, 0], [0.38, 0], [0.5, 0.075], [0.62, 0], [0.88, 0], [1, 0.1]] as const) sheen.addColorStop(o, `rgba(255,255,255,${v})`)
    g.fillStyle = sheen
    g.beginPath()
    g.arc(R, R, R * 0.965, 0, TAU)
    g.arc(R, R, R * 0.36, 0, TAU, true)
    g.fill()
    // Progress ring
    g.lineWidth = 2.5 * dpr
    g.strokeStyle = '#0b0c0d'
    g.beginPath()
    g.arc(R, R, R * 0.38, 0, TAU)
    g.stroke()
    if (dur) {
      g.strokeStyle = held === 'scratch' ? '#fff' : DECK_COLOR[d]
      g.beginPath()
      g.arc(R, R, R * 0.38, -Math.PI / 2, -Math.PI / 2 + clamp(pos / dur, 0, 1) * TAU)
      g.stroke()
    }
  })

  return (
    <div className="jog">
      <canvas
        ref={canvas}
        aria-label={`Jog wheel, deck ${d ? '2' : '1'}`}
        title="Turn the platter to scratch. Turn the outer rim to nudge the beat."
        {...handlers}
      />
    </div>
  )
}

function paintBody(w: number, dpr: number, art: ImageBitmap | null) {
  const c = document.createElement('canvas')
  c.width = c.height = w
  const g = c.getContext('2d')!
  const R = w / 2
  g.translate(R, R)
  const disc = (r: number, fill: string | CanvasGradient) => {
    g.fillStyle = fill
    g.beginPath()
    g.arc(0, 0, r, 0, TAU)
    g.fill()
  }
  // Knurled rim
  disc(R * 0.995, '#08090a')
  disc(R * 0.975, '#3a3d40')
  const teeth = 72
  for (let i = 0; i < teeth; i++) {
    g.save()
    g.rotate((i / teeth) * TAU)
    g.fillStyle = i % 2 ? '#2a2c2f' : '#4a4d51'
    g.fillRect(-R * 0.022, -R * 0.972, R * 0.044, R * 0.13)
    g.restore()
  }
  disc(R * 0.85, '#131415')
  // Finger dimples
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU
    g.fillStyle = '#26282a'
    g.beginPath()
    g.arc(Math.cos(a) * R * 0.905, Math.sin(a) * R * 0.905, R * 0.022, 0, TAU)
    g.fill()
  }
  // Vinyl
  disc(R * 0.825, '#1b1c1e')
  g.lineWidth = Math.max(0.6, dpr * 0.5)
  for (let r = R * 0.42; r < R * 0.81; r += 2.4 * dpr) {
    g.strokeStyle = Math.round(r / (2.4 * dpr)) % 6 === 0 ? '#101112' : '#232527'
    g.beginPath()
    g.arc(0, 0, r, 0, TAU)
    g.stroke()
  }
  // Centre label
  disc(R * 0.36, '#0e0f10')
  if (art) {
    g.save()
    g.beginPath()
    g.arc(0, 0, R * 0.345, 0, TAU)
    g.clip()
    g.drawImage(art, -R * 0.345, -R * 0.345, R * 0.69, R * 0.69)
    g.restore()
  } else {
    disc(R * 0.345, '#2b2d30')
    disc(R * 0.2, '#242629')
  }
  disc(R * 0.03, '#0b0c0d')
  return c
}
