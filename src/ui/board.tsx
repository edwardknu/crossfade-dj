import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { DeckId } from '../engine/dsp/deckbank'
import { FX, fmtDiv } from '../engine/dsp/fxdefs'
import { matchTempo, phaseError } from '../engine/dsp/grid'
import { rackBeats } from '../engine/dsp/rack'
import { eqLabel, faderGain, fmtDb, trimDb } from '../engine/mixer'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { get, PAD_MODES, set, useStore, type PadMode } from '../state/store'
import { Btn, useDrag } from './controls'
import { clock, DropDeck, keyText, Live } from './deck'
import { useJog } from './jog'
import { useFullscreen } from './fullscreen'
import { useCanvas, useFrame } from './raf'
import { shiftDown, shiftKey, shiftSpent, shiftUp } from './shift'
import { closeSecond, openSecond, secondWindow, useWin } from './windows'

/**
 * The Hercules DJControl Inpulse 300 MK2 seen from above. Positions are in millimetre-like units measured from a
 * straight-down picture of the board (its body is 1382 by 815 of them), so everything sits where it does on the
 * real one. Deck 2 is deck 1 moved sideways, not mirrored. What each control does follows the board's manual.
 */
const DECK2 = 862
const u = (n: number) => `calc(var(--u) * ${Math.round(n * 100) / 100})`
/** Box centred on x, y. */
const at = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: u(x - 10 - w / 2), top: u(y - 135 - h / 2), width: u(w), height: u(h) })

const Text = ({ x, y, children, size = 9.5, turn = 0, className = '' }: { x: number; y: number; children: ReactNode; size?: number; turn?: number; className?: string }) => (
  <span className={`hw-text ${className}`} style={{ left: u(x - 10), top: u(y - 135), fontSize: u(size), transform: `translate(-50%, -50%) rotate(${turn}deg)` }}>{children}</span>
)
/** White plate printed under a button: what it does with SHIFT. */
const Plate = ({ x, y, w, h = 10, children }: { x: number; y: number; w: number; h?: number; children: ReactNode }) => (
  <span className="hw-plate" style={{ ...at(x, y, w, h), fontSize: u(h * 0.86) }}>{children}</span>
)
const Line = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => <i className="hw-line" style={at(x, y, w, h)} />

// ---- controls ----------------------------------------------------------------------------------

interface KeyProps {
  d: DeckId
  x: number
  y: number
  w: number
  h: number
  label: string
  hint: string
  lit?: boolean
  flash?: boolean
  look?: string
  size?: number
  onDown: () => void
  onUp?: () => void
  /** with SHIFT held; without it, SHIFT makes no difference */
  onShift?: () => void
  children?: ReactNode
}
function Key({ d, x, y, w, h, label, hint, lit, flash, look = 'red', size = 10.5, onDown, onUp, onShift, children }: KeyProps) {
  const plain = useRef(false)
  return (
    <Btn
      bare className={`hw-key ${look} ${flash ? 'flash' : ''}`} lit={lit} label={label} hint={hint} style={{ ...at(x, y, w, h), fontSize: u(size) }}
      onDown={() => {
        const shift = !!onShift && get().shift[d]
        plain.current = !shift
        if (shift) onShift!()
        else onDown()
        if (get().shift[d]) shiftSpent(d)
      }}
      onUp={() => plain.current && onUp?.()}
    >
      {children}
    </Btn>
  )
}

interface DialProps {
  x: number
  y: number
  value: number
  min?: number
  max?: number
  reset?: number
  name: string
  hint: string
  look?: string
  size?: number
  text?: number
  title: string
  format: (v: number) => string
  onChange: (v: number) => void
}
const SWEEP = 144
/** Knob with the five printed marks around it. */
function Dial({ x, y, value, min = -1, max = 1, reset = 0, name, hint, look = '', size = 48, text = 38, title, format, onChange }: DialProps) {
  const drag = useDrag({ value, min, max, reset, onChange, travel: () => 170, axis: 'y', turn: true, detent: min < 0 ? 0 : undefined })
  const a = ((value - min) / (max - min)) * 2 * SWEEP - SWEEP
  return (
    <>
      <svg className="hw-ticks" viewBox="-50 -50 100 100" style={at(x, y, 84, 84)} aria-hidden>
        {look === 'filter'
          ? Array.from({ length: 10 }, (_, i) => (i < 5 ? 58 + i * 21 : 218 + (i - 5) * 21)).map((t) => <path key={t} d="M-4.5 -38a38 38 0 0 1 9 0l-.8 5.500a33 33 0 0 0 -7.4 0z" transform={`rotate(${t})`} className="dash" />)
          : [-144, -72, 0, 72, 144].map((t) => <path key={t} d="M0 -43V-32" transform={`rotate(${t})`} />)}
      </svg>
      <div className={`hw-dial ${look}`} {...drag} title={hint} aria-label={name} aria-valuetext={format(value)} style={at(x, y, size, size)}>
        <span className="hw-reach" />
        <i style={{ transform: `rotate(${a}deg)` }} />
        <output style={{ fontSize: u(13) }}>{format(value)}</output>
      </div>
      <Text x={x} y={y + text}>{title}</Text>
    </>
  )
}

interface SliderProps {
  x: number
  y: number
  /** travel of the cap's centre */
  run: number
  wide: number
  cap: [number, number]
  axis?: 'x' | 'y'
  value: number
  min?: number
  max?: number
  invert?: boolean
  reset?: number
  detent?: number
  name: string
  hint: string
  ticks?: number
  format: (v: number) => string
  onChange: (v: number) => void
}
function Slider({ x, y, run, wide, cap, axis = 'y', value, min = 0, max = 1, invert, reset, detent, name, hint, ticks = 0, format, onChange }: SliderProps) {
  const bar = useRef<HTMLElement>(null)
  const drag = useDrag({
    value, min, max, onChange, reset, axis, invert, detent,
    travel: () => {
      const r = bar.current!.getBoundingClientRect()
      return Math.max(30, axis === 'x' ? r.width : r.height)
    },
  })
  const f = (value - min) / (max - min)
  const p = (axis === 'y' ? (invert ? f : 1 - f) : f) * 100
  const long = run + cap[axis === 'y' ? 1 : 0]
  return (
    <div className={`hw-slider ${axis}`} {...drag} title={hint} aria-label={name} aria-orientation={axis === 'y' ? 'vertical' : 'horizontal'} aria-valuetext={format(value)} style={axis === 'y' ? at(x, y, wide, long) : at(x, y, long, wide)}>
      <span className="run" ref={bar} style={axis === 'y' ? { top: u(cap[1] / 2), height: u(run) } : { left: u(cap[0] / 2), width: u(run) }}>
        {Array.from({ length: ticks }, (_, i) => <i key={i} className={i % ((ticks - 1) / 2) === 0 ? 'big' : ''} style={{ top: `${(i / (ticks - 1)) * 100}%` }} />)}
        <b className="slot" />
        <b className="cap" style={{ width: u(cap[0]), height: u(cap[1]), [axis === 'y' ? 'top' : 'left']: p + '%' }} />
      </span>
      <output style={{ fontSize: u(13) }}>{format(value)}</output>
    </div>
  )
}

// ---- jog wheel ---------------------------------------------------------------------------------

const TAU = Math.PI * 2
/** The real wheel has no motor: it only turns when you turn it. */
function Wheel({ d }: { d: DeckId }) {
  const { canvas, size } = useCanvas()
  const { turned, handlers } = useJog(d, canvas, 0.865)
  const drawn = useRef('')
  const art = useRef<{ rev: number; c: HTMLCanvasElement } | null>(null)
  useFrame(() => {
    const c = canvas.current
    const { w, rev } = size.current
    if (!c || !w) return
    const sig = `${turned.current.toFixed(3)}|${rev}`
    if (sig === drawn.current) return
    drawn.current = sig
    if (art.current?.rev !== rev) art.current = { rev, c: paintWheel(w) }
    const g = c.getContext('2d')!
    const R = w / 2
    g.clearRect(0, 0, w, w)
    g.save()
    g.translate(R, R)
    g.rotate(turned.current)
    g.drawImage(art.current.c, -R, -R)
    g.restore()
    // The light stays where it is while the wheel turns.
    const sheen = g.createConicGradient(-0.35, R, R)
    for (const [o, v] of [[0, 0.03], [0.07, 0.15], [0.17, 0.05], [0.3, 0.01], [0.46, 0.01], [0.55, 0.1], [0.66, 0.19], [0.78, 0.05], [0.9, 0.01], [1, 0.03]] as const) sheen.addColorStop(o, `rgba(255,255,255,${v})`)
    g.fillStyle = sheen
    g.beginPath()
    g.arc(R, R, R * 0.79, 0, TAU)
    g.arc(R, R, R * 0.345, 0, TAU, true)
    g.fill()
  })
  const x = d * DECK2
  return (
    <canvas
      ref={canvas} className="hw-wheel" style={at(262 + x, 451, 428, 428)} aria-label={`Jog wheel, deck ${d + 1}`} {...handlers}
      title="Playing: the top scratches (while Vinyl is on), the outer ring speeds up or slows down. Paused: moves through the track, faster with SHIFT."
    />
  )
}

function paintWheel(w: number) {
  const c = document.createElement('canvas')
  c.width = c.height = w
  const g = c.getContext('2d')!
  const R = w / 2
  g.translate(R, R)
  const disc = (r: number, fill: string | CanvasGradient) => {
    g.fillStyle = fill
    g.beginPath()
    g.arc(0, 0, R * r, 0, TAU)
    g.fill()
  }
  const ring = (r: number, width: number, stroke: string) => {
    g.strokeStyle = stroke
    g.lineWidth = Math.max(0.75, R * width)
    g.beginPath()
    g.arc(0, 0, R * r, 0, TAU)
    g.stroke()
  }
  const side = g.createRadialGradient(0, 0, R * 0.84, 0, 0, R)
  side.addColorStop(0, '#050505')
  side.addColorStop(0.35, '#1b1c1d')
  side.addColorStop(0.75, '#0b0b0c')
  side.addColorStop(1, '#000')
  disc(1, side)
  // Shallow finger grips moulded into the sloping side
  for (let i = 0; i < 10; i++) {
    g.save()
    g.rotate((i / 10) * TAU + 0.2)
    const s = g.createLinearGradient(0, -R * 0.13, 0, R * 0.13)
    s.addColorStop(0, 'rgba(78,80,82,0)')
    s.addColorStop(0.62, 'rgba(78,80,82,.34)')
    s.addColorStop(0.7, 'rgba(0,0,0,.28)')
    s.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = s
    g.beginPath()
    g.ellipse(R * 0.93, 0, R * 0.045, R * 0.13, 0.28, 0, TAU)
    g.fill()
    g.restore()
  }
  disc(0.865, '#232425')
  ring(0.862, 0.006, '#47494b')
  ring(0.845, 0.008, '#0c0c0d')
  disc(0.825, '#1c1d1e')
  disc(0.8, '#141415')
  for (let r = 0.36; r < 0.785; r += 0.0075) ring(r, 0.002, Math.round(r / 0.0075) % 9 ? '#1d1e1f' : '#0a0a0b')
  ring(0.795, 0.011, '#eceeec')
  disc(0.34, '#0a0a0b')
  ring(0.34, 0.011, '#eceeec')
  // A mark, so you can see it turn
  g.fillStyle = '#eceeec'
  g.beginPath()
  g.arc(0, -R * 0.23, R * 0.032, 0, TAU)
  g.fill()
  ring(0.075, 0.02, '#eceeec')
  return c
}

// ---- beatmatch guide ---------------------------------------------------------------------------

/** What the four red arrows and the green light of one deck should show. */
export function guideFor(d: DeckId): { slower: boolean; faster: boolean; centre: boolean; fwd: boolean; rev: boolean } {
  const s = get()
  const me = s.decks[d]
  const centre = Math.abs(me.tempo - 1) < 0.0005
  const off = { slower: false, faster: false, centre, fwd: false, rev: false }
  const o = (1 - d) as DeckId
  const lead = s.decks[o]
  if (!s.guide || !engine || engine.leader !== o || !me.track?.grid || !lead.track?.grid) return off
  const { factor, tempo } = matchTempo(lead.track.grid.bpm * lead.tempo, me.track.grid.bpm)
  const diff = me.tempo / tempo - 1
  const out = { ...off, slower: diff > 0.0006, faster: diff < -0.0006 }
  if (!me.playing || !lead.playing) return out
  const beat = (k: DeckId) => {
    const g = s.decks[k].track!.grid!
    return ((engine.position(k) - g.anchor) * g.bpm) / 60
  }
  const late = (phaseError(beat(o), beat(d), factor) * 60) / (me.track.grid.bpm * me.tempo)
  return { ...out, fwd: late > 0.012, rev: late < -0.012 }
}

function Guides({ d }: { d: DeckId }) {
  const el = useRef<HTMLDivElement>(null)
  const last = useRef('')
  const x = d * DECK2
  useFrame(() => {
    const g = guideFor(d)
    const sig = Object.entries(g).filter(([, v]) => v).map(([k]) => k).join(' ')
    if (sig !== last.current || !el.current!.dataset.on) el.current!.dataset.on = (last.current = sig) || 'none'
  })
  return (
    <div className="hw-guides" ref={el} aria-hidden>
      <svg className="g-fwd" viewBox="0 0 24 24" style={at(214.5 + x, 691.5, 24, 24)}><path d="M0 0L23 9.500V22z" /></svg>
      <svg className="g-rev" viewBox="0 0 24 24" style={at(321.5 + x, 691.5, 24, 24)}><path d="M24 0L1 9.500V22z" /></svg>
      <svg className="g-slower" viewBox="0 0 10 15" style={at(496 + x, 821, 10, 16)}><path d="M1 0L9 13L1 14z" /></svg>
      <svg className="g-faster" viewBox="0 0 10 15" style={at(496 + x, 850, 10, 16)}><path d="M9 0L9 14 3 14z" transform="rotate(180 5 7)" /></svg>
      <i className="g-centre" style={at(496 + x, 835, 11, 4.5)} />
      <Text x={214 + x} y={676} size={9} turn={22}>FWD +</Text>
      <Text x={322 + x} y={677} size={9} turn={-22}>REV −</Text>
      <svg className="hw-ticks" viewBox="0 0 60 14" style={at(268 + x, 694, 60, 14)}><path d="M1 7H59M6 7V1M19 7V1M32 7V1M45 7V1M58 7V1M1 7V13M14 7V13M27 7V13M40 7V13M53 7V13" /></svg>
      <Text x={268 + x} y={708}>BEAT ALIGN</Text>
    </div>
  )
}

// ---- one deck ----------------------------------------------------------------------------------

export const MODE_KEYS: { x: number; text: string; main: PadMode; alt: PadMode; hint: string }[] = [
  { x: 151.7, text: 'HOT CUE', main: 'cue', alt: 'tone', hint: 'Mode 1, Hot Cue: a pad saves a spot, then jumps to it. SHIFT + pad deletes it. With SHIFT, mode 5, TonePlay: the last hot cue at different notes.' },
  { x: 227, text: 'LOOP', main: 'roll', alt: 'fx', hint: 'Mode 2, Loop: hold a pad to loop 1/16 beat up to 8 beats. With SHIFT, mode 6: pads 1 to 3 switch the three effects, 5 to 7 change them.' },
  { x: 302.5, text: 'SLICER', main: 'slicer', alt: 'sliceloop', hint: 'Mode 3, Slicer: hold a pad to repeat that eighth of the current section. With SHIFT, mode 7, Slicer Loop: the section stays in place.' },
  { x: 377.7, text: 'SAMPLER', main: 'sampler', alt: 'jump', hint: 'Mode 4, Sampler: a pad plays its sound, SHIFT + pad stops it. With SHIFT, mode 8, BeatJump: jump back or forward 1, 2, 4 or 8 beats.' },
]
const pct = (v: number) => Math.round(v * 100) + '%'

/** What a pad does right now and how brightly it is lit: 0 off, 1 available, 2 on. */
function usePad(d: DeckId, i: number): { light: 0 | 1 | 2; does: string } {
  const k = useStore((s) => s.decks[d])
  const rack = useStore((s) => s.racks[d])
  const sample = useStore((s) => s.samples[d * 8 + i])
  const sounding = useStore((s) => s.samplesPlaying[d * 8 + i])
  const held = k.held.includes(i)
  const on = (x: boolean, ready = true) => (x ? 2 : ready ? 1 : 0) as 0 | 1 | 2
  switch (k.padMode) {
    case 'cue': {
      const c = k.track?.hotCues[i]
      return { light: c ? 2 : 0, does: c ? `hot cue ${c.name || clock(c.pos, true)}` : 'set a hot cue here' }
    }
    case 'tone': {
      const t = A.TONES[i]
      return { light: on(k.tone === t, !!k.track?.hotCues.some(Boolean)), does: t ? `last hot cue, ${t > 0 ? '+' : '−'}${Math.abs(t)} semitones` : 'last hot cue, original note' }
    }
    case 'roll': return { light: on(held, k.playing), does: `loop ${fmtDiv(A.ROLL_SIZES[i])} beat while held` }
    case 'slicer': case 'sliceloop': return { light: on(held, !!k.track?.grid), does: `slice ${i + 1} while held` }
    case 'sampler': return { light: on(sounding, !!sample), does: sample ? `sample ${sample.name}` : 'empty sampler pad' }
    case 'jump': return { light: on(false, !!k.track), does: `${A.JUMPS[i] < 0 ? 'back' : 'forward'} ${Math.abs(A.JUMPS[i])} beats` }
    case 'fx':
      if (i < 3) return { light: on(rack.on && rack.slots[i].on), does: `${FX[rack.slots[i].id].name} on or off` }
      if (i === 3) return { light: 1, does: 'show or hide the effects in the software' }
      return i < 7 ? { light: 1, does: `change effect ${i - 3}, now ${FX[rack.slots[i - 4].id].name}` } : { light: 0, does: 'nothing in this mode' }
  }
}

function PadKey({ d, i }: { d: DeckId; i: number }) {
  const { light, does } = usePad(d, i)
  const x = [152, 227, 302.7, 377.9][i % 4] + d * DECK2
  return (
    <Key
      d={d} x={x} y={i < 4 ? 805 : 881} w={60} h={60} size={11} look={`pad l${light}`} lit={light === 2} label={`Pad ${i + 1}, deck ${d + 1}: ${does}`} hint={does[0].toUpperCase() + does.slice(1)}
      onDown={() => A.padDown(d, i)} onUp={() => A.padUp(d, i)} onShift={() => A.padShift(d, i)}
    >
      {i + 1}
    </Key>
  )
}

function Deck({ d }: { d: DeckId }) {
  const k = useStore((s) => s.decks[d])
  const rack = useStore((s) => s.racks[d])
  const shift = useStore((s) => s.shift[d])
  const x = d * DECK2
  const n = d + 1
  const mode = PAD_MODES.indexOf(k.padMode)
  const loaded = !!k.track
  const nextRange = () => {
    A.setRange(d, A.RANGES[(A.RANGES.indexOf(k.range) + 1) % A.RANGES.length])
  }
  return (
    <DropDeck d={d} className="hw-deck" name={`Deck ${n}`}>
      <Text x={134 + x} y={168}>FX</Text>
      <Line x={117 + x} y={168.5} w={15} h={1} /><Line x={151 + x} y={168.5} w={15} h={1} />
      <Key d={d} x={134.5 + x} y={186.5} w={55} h={22} look="red corner" lit={rack.on} label={`Effects on, deck ${n}`} hint={`Effect on or off (now ${rack.slots.filter((s) => s.on).map((s) => FX[s.id].name).join(', ') || FX[rack.slots[0].id].name}). SHIFT + ON changes the effect.`} onDown={() => A.toggleRack(d)} onShift={() => A.nextRackFx(d, 0)}>ON</Key>
      <Dial x={216 + x} y={185.5} title="DEPTH" name={`Effect depth, deck ${n}`} hint="How strong the effect is" min={0} max={1} reset={0.5} value={rack.depth} format={pct} onChange={(depth) => A.setRack(d, { depth })} />
      <Dial x={320 + x} y={185.5} title="BEAT" name={`Effect beat, deck ${n}`} hint="Length of the effect's cycle, in beats" min={0} max={1} reset={0.5} value={rack.beat} format={(v) => fmtDiv(rackBeats(v)) + ' beat'} onChange={(v) => A.setMacro(d, v)} />
      <Text x={449 + x} y={210} size={35} className="num-big">{n}</Text>
      <svg className="hw-search" viewBox="-250 -250 500 500" style={at(262 + x, 451, 500, 500)} aria-hidden>
        <path d={arcBand(26.5, 31.5)} /><path d={arcBand(33, 57.5)} /><path d={arcBand(59, 64)} />
        <path id={`search${d}`} d="M125.5 -200A236 236 0 0 1 212 -103" className="guide" />
        <text><textPath href={`#search${d}`} startOffset="22%">SEARCH</textPath></text>
      </svg>
      <Wheel d={d} />

      <Key d={d} x={485 + x} y={611.5} w={30} h={30} look="red round" lit={k.quantize} label={`Quantize, deck ${n}`} hint="Quantize: cues and loops land on the beat. SHIFT + Q changes how far the tempo fader reaches." onDown={() => A.toggleOpt(d, 'quantize')} onShift={nextRange}>Q</Key>
      <Plate x={486 + x} y={635.5} w={35}>RANGE</Plate>
      <Key d={d} x={450 + x} y={651} w={30} h={30} size={9} look="red round" lit={shift ? k.vinyl : k.slip} label={`Slip, deck ${n}`} hint="Slip: the track keeps moving silently underneath while you scratch or loop. SHIFT + SLIP turns Vinyl (scratching) on or off; hold SHIFT to see which." onDown={() => A.toggleOpt(d, 'slip')} onShift={() => A.patchDeck(d, { vinyl: !k.vinyl })}>SLIP</Key>
      <Plate x={451 + x} y={674} w={31}>VINYL</Plate>

      <Key d={d} x={87.3 + x} y={651} w={30} h={30} size={9} look="red round" lit={k.loopOn} label={`Loop on, deck ${n}`} hint={`Loop ${fmtDiv(k.loopBeats)} beats from here, or leave the loop`} onDown={() => A.toggleLoop(d)}>ON</Key>
      <Key d={d} x={64 + x} y={688} w={35} h={19} size={9} look="red corner" lit={k.loopOn || k.loopIn !== null} flash={k.loopEdit === 'in'} label={`Loop in, deck ${n}`} hint="Marks where a loop starts. While looping: press, then turn the jog wheel to move the start. SHIFT halves the loop." onDown={() => A.loopPoint(d, 'in')} onShift={() => A.resizeLoop(d, 0.5)}>IN</Key>
      <Key d={d} x={111 + x} y={688} w={35} h={19} size={9} look="red corner" lit={k.loopOn} flash={k.loopEdit === 'out'} label={`Loop out, deck ${n}`} hint="Marks the end and starts looping. While looping: press, then turn the jog wheel to move the end. SHIFT doubles the loop." onDown={() => A.loopPoint(d, 'out')} onShift={() => A.resizeLoop(d, 2)}>OUT</Key>
      <Plate x={60.5 + x} y={704.5} w={34}>1/2X</Plate>
      <Plate x={114 + x} y={704.5} w={34}>2X</Plate>
      <Text x={86.5 + x} y={715}>LOOP</Text>
      <Line x={56 + x} y={715.5} w={25} h={1} /><Line x={115.5 + x} y={715.5} w={22} h={1} />
      <Guides d={d} />

      <Btn bare className="hw-key shift" lit={shift} label={`Shift, deck ${n}`} hint="Hold for the functions on the white plates. With a mouse: click once and it counts for the next button, or hold Shift on the keyboard." style={{ ...at(75.6 + x, 751, 60, 20), fontSize: u(10) }} onDown={() => shiftDown(d)} onUp={() => shiftUp(d)}>SHIFT</Btn>
      <Key d={d} x={76 + x} y={791} w={60} h={31} size={12} lit={k.synced} label={`Sync, deck ${n}`} hint="Match the other deck's tempo and line up the beats. SHIFT + SYNC makes this deck the one to follow." onDown={() => A.toggleSync(d)} onShift={() => A.makeLead(d)}>SYNC</Key>
      <Key d={d} x={76 + x} y={839.5} w={60} h={37} size={12.5} lit={loaded && !k.playing} label={`Cue, deck ${n}`} hint="Paused: sets the cue point here. Playing: goes back to it and stops. SHIFT + CUE goes to the start of the track." onDown={() => A.cueDown(d)} onUp={() => A.cueUp(d)} onShift={() => A.stop(d)}>CUE</Key>
      <Key d={d} x={77.3 + x} y={892} w={61} h={38} look="green" lit={k.playing} label={`Play or pause, deck ${n}`} hint="Play or pause" onDown={() => A.togglePlay(d)}>
        <svg viewBox="0 0 34 14" aria-hidden><path d="M1 2l9 5-9 5zM19 2h3v10h-3zM26 2h3v10h-3z" /><path d="M16.5 0L12 14" className="slash" /></svg>
      </Key>
      {MODE_KEYS.map((m, i) => (
        <Key key={m.text} d={d} x={m.x + x} y={750} w={60} h={19} size={9} look="white" lit={mode % 4 === i} flash={mode === i + 4} label={`${m.text} pads, deck ${n}`} hint={m.hint} onDown={() => A.setPadMode(d, m.main)} onShift={() => A.setPadMode(d, m.alt)}>
          {m.text}<sub>{i + 1}</sub>
        </Key>
      ))}
      {MODE_KEYS.map((m, i) => <Plate key={m.text} x={m.x - 0.7 + x} y={766} w={56} h={8.8}>MODE {i + 5}</Plate>)}
      {Array.from({ length: 8 }, (_, i) => <PadKey key={i} d={d} i={i} />)}

      <i className="hw-well" style={at(456 + x, 834.5, 58, 188)} />
      <Text x={456 + x} y={757} size={10}>TEMPO</Text>
      <Slider
        x={456 + x} y={833.8} run={107} wide={62} cap={[53, 55]} ticks={11} min={-1} max={1} reset={0} detent={0} invert value={(k.tempo - 1) / k.range} name={`Tempo, deck ${n}`}
        hint={`Up is slower, down is faster, up to ${pct(k.range)}. Double-click for the original speed.`} format={(v) => `${v > 0 ? '+' : ''}${(v * k.range * 100).toFixed(1)}%`} onChange={(v) => A.setTempo(d, 1 + v * k.range)}
      />
      <Text x={495.5 + x} y={780} size={15}>−</Text>
      <Text x={495.5 + x} y={888} size={15}>+</Text>
      <i className="hw-dot" style={at(419 + x, 834.6, 4.5, 4.5)} />
    </DropDeck>
  )
}

function arcBand(from: number, to: number) {
  const p = (a: number, r: number) => `${r * Math.sin((a * Math.PI) / 180)} ${-r * Math.cos((a * Math.PI) / 180)}`
  return `M${p(from, 247)}A247 247 0 0 1 ${p(to, 247)}L${p(to, 231)}A231 231 0 0 0 ${p(from, 231)}z`
}

// ---- mixer -------------------------------------------------------------------------------------

function Strip({ d }: { d: DeckId }) {
  const m = useStore((s) => s.mixer)
  const x = 582 + d * 233
  const n = d + 1
  return (
    <>
      <Key d={d} x={x} y={164} w={55} h={23} look="dark" size={10} label={`Load deck ${n}`} hint={`Load the song selected in the library on deck ${n}`} onDown={() => A.loadSelected(d)}>LOAD</Key>
      <Dial x={x} y={216} title="GAIN" name={`Gain, deck ${n}`} hint="Level before the volume fader. Aim for the green lights." value={m.trim[d]} format={(v) => fmtDb(trimDb(v))} onChange={(v) => A.setTrim(d, v)} />
      {(['HIGH', 'MID', 'LOW'] as const).map((t, i) => (
        <Dial key={t} x={x} y={[303.7, 390, 475.7][i]} title={t} name={`${t[0]}${t.slice(1).toLowerCase()} EQ, deck ${n}`} hint={`${t[0]}${t.slice(1).toLowerCase()} sounds. All the way left removes them.`} value={m.eq[d][2 - i]} format={eqLabel} onChange={(v) => A.setEq(d, 2 - i, v)} />
      ))}
      <Dial x={x} y={562.6} title="FILTER" name={`Filter, deck ${n}`} look="filter" size={50} hint="Left takes away the highs, right takes away the lows, the middle is off" value={m.filter[d]} format={(v) => (Math.abs(v) < 0.02 ? 'Off' : v < 0 ? 'Low-pass' : 'High-pass')} onChange={(v) => A.setFilter(d, v)} />
      <Key d={d} x={x + 1} y={625.7} w={54} h={22} lit={m.cue[d]} label={`Headphones, deck ${n}`} hint={`Hear deck ${n} in the headphones`} onDown={() => A.togglePfl(d)}>
        <svg viewBox="0 0 20 16" aria-hidden><path d="M4 14.500A7 7 0 1 1 16 14.5" className="slash" /><path d="M3 10h3v5H3zM14 10h3v5h-3z" /></svg>
      </Key>
      <Slider x={x} y={752} run={110} wide={72} cap={[65, 27]} ticks={9} value={m.fader[d]} name={`Volume, deck ${n}`} hint={`Volume of deck ${n}`} format={pct} onChange={(v) => A.setFader(d, v)} />
    </>
  )
}

const LEVELS = [-30, -21, -12, -5, -1]
/** Five lights per column: deck 1, master left and right, deck 2. */
function Lights() {
  const el = useRef<HTMLDivElement>(null)
  const hold = useRef([0, 0, 0, 0])
  const last = useRef('')
  useFrame(() => {
    if (!engine || !el.current) return
    const { ch, master } = engine.levels
    const raw = [Math.max(...ch[0]), master[0], master[1], Math.max(...ch[1])]
    hold.current = raw.map((v, i) => Math.max(v, hold.current[i] * 0.94))
    const lit = hold.current.map((v) => LEVELS.filter((l) => v > 0.001 && 20 * Math.log10(v) > l).length)
    if (lit.join() === last.current) return
    last.current = lit.join()
    ;[...el.current.children].forEach((c, i) => ((c as HTMLElement).dataset.n = String(lit[i])))
  })
  return (
    <div className="hw-vu" style={at(699.7, 766, 82, 141)} aria-hidden>
      <div className="cols" ref={el}>
        {[671, 692.6, 707, 729].map((x) => <span key={x} style={{ left: u(x - 658.7 - 2.5) }}>{LEVELS.map((l) => <i key={l} />)}</span>)}
      </div>
      <b style={{ left: u(12.3), fontSize: u(6) }}>1</b><b style={{ left: '50%', fontSize: u(5) }}>MASTER</b><b style={{ left: u(70.3), fontSize: u(6) }}>2</b>
      <em style={{ left: u(25) }} /><em style={{ left: u(56) }} />
    </div>
  )
}

/** BROWSER encoder: turn it (drag round, scroll, or arrow keys) and press it. The ring flashes on the beat. */
function Encoder() {
  const el = useRef<HTMLDivElement>(null)
  const grab = useRef<{ id: number; a: number; left: number; moved: boolean; swipe: boolean } | null>(null)
  const turn = useRef(0)
  const step = (by: 1 | -1) => {
    turn.current += by * 18
    el.current!.style.setProperty('--turn', turn.current + 'deg')
    A.browseBy(by)
  }
  const press = () => {
    const shift = get().shift[0] || get().shift[1]
    A.browsePress(shift)
    if (shift) ([0, 1] as const).forEach(shiftSpent)
  }
  useEffect(() => {
    const n = el.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.deltaY || e.deltaX) step((e.deltaY || e.deltaX) > 0 ? 1 : -1)
    }
    n.addEventListener('wheel', wheel, { passive: false })
    return () => n.removeEventListener('wheel', wheel)
  }, [])
  useFrame(() => {
    const l = engine?.leader ?? 0
    const t = get().decks[l]
    let glow = 0.35
    if (t.playing && t.track?.grid) {
      const b = ((engine.position(l) - t.track.grid.anchor) * t.track.grid.bpm) / 60
      glow = 0.35 + 0.65 * (1 - (b - Math.floor(b))) ** 2
    }
    el.current?.style.setProperty('--glow', glow.toFixed(2))
  })
  const angle = (e: React.PointerEvent) => {
    const r = el.current!.getBoundingClientRect()
    return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2)
  }
  return (
    <div
      ref={el} className="hw-encoder" role="spinbutton" tabIndex={0} aria-label="Browser" style={at(699, 215.7, 80, 80)}
      title="Turn (scroll or drag round) to move through the library. Press to switch between songs and playlists. SHIFT + press goes back to all tracks."
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const swipe = e.pointerType === 'touch'
        grab.current = { id: e.pointerId, a: swipe ? e.clientX : angle(e), left: 0, moved: false, swipe }
      }}
      onPointerMove={(e) => {
        const g = grab.current
        if (g?.id !== e.pointerId) return
        // Fingers swipe sideways, like on the other knobs; a mouse drags round. One step is 26 pixels or 18 degrees.
        const a = g.swipe ? e.clientX : angle(e)
        let da = g.swipe ? ((a - g.a) / 26) * 0.32 : a - g.a
        if (da > Math.PI) da -= TAU
        if (da < -Math.PI) da += TAU
        g.a = a
        g.left += da
        while (Math.abs(g.left) > 0.32) {
          const by = g.left > 0 ? 1 : -1
          g.left -= by * 0.32
          g.moved = true
          step(by)
        }
      }}
      onPointerUp={(e) => {
        if (grab.current?.id !== e.pointerId) return
        if (!grab.current.moved) press()
        grab.current = null
      }}
      onPointerCancel={() => (grab.current = null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') step(e.key === 'ArrowDown' ? 1 : -1)
        else if (e.key === 'Enter') press()
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <span className="hw-reach" />
      <i />
    </div>
  )
}

const volume = (v: number) => (v <= 0 ? 'Off' : fmtDb(20 * Math.log10(faderGain(v))))

function Centre() {
  const m = useStore((s) => s.mixer)
  const guide = useStore((s) => s.guide)
  const match = useStore((s) => s.view.kind === 'match')
  return (
    <>
      <i className="hw-silver" style={at(698.5, 489.5, 95, 705)} />
      <Encoder />
      <Text x={699} y={266.6} className="on-silver">BROWSER</Text>
      <Key d={0} x={699} y={292} w={33} h={33} look="dark round" lit={match} label="Assistant" hint="Suggests songs that go well with the one playing: close in tempo, keys that fit first. Press again for the whole library." onDown={A.toggleAssist}>
        <svg viewBox="0 0 16 16" aria-hidden><path d="M2 3h2v1.500H2zM6 3h8v1.500H6zM2 6h2v1.500H2zM6 6h8v1.500H6zM2 9h2v1.500H2zM6 9h8v1.500H6zM2 12h2v1.500H2zM6 12h8v1.500H6z" /></svg>
      </Key>
      <Text x={699} y={317} className="on-silver">ASSISTANT</Text>
      <Text x={699} y={391} size={16} className="on-silver brand">Crossfade</Text>
      <Dial x={699} y={475} title="MASTER" name="Master volume" hint="Volume of the speakers. Recordings are not affected." min={0} max={1} reset={0.85} value={m.master} format={volume} onChange={(master) => A.patchMixer({ master })} />
      <Dial x={699} y={562.6} title="HEADPHONES" name="Headphone volume" hint="Volume of the headphones" min={0} max={1} reset={0.7} value={m.phones} format={volume} onChange={(phones) => A.patchMixer({ phones })} />
      <Key d={0} x={699} y={625} w={55} h={23} size={10} lit={m.cueMix > 0} label="Master in headphones" hint="Hear what the audience hears in your headphones too" onDown={() => A.patchMixer({ cueMix: m.cueMix > 0 ? 0 : 0.5 })}>MASTER</Key>
      <Key d={0} x={699} y={666.5} w={57} h={23} look="white" lit={guide} label="Beatmatch guide" hint="Lights the red arrows: beside the tempo fader, which way to move it; under the jog wheel, which way to turn it" onDown={() => A.toggleGuide()}>
        <svg viewBox="0 0 34 12" aria-hidden><path d="M13 2v5L2 4zM21 2v5l11-3z" /></svg>
      </Key>
      <Text x={699} y={687.7} className="on-silver">BEATMATCH GUIDE</Text>
      <Lights />
      <Line x={634} y={390} w={1.2} h={234} /><Line x={764} y={390} w={1.2} h={234} />
      <Text x={634} y={267}>EQ</Text><Text x={764} y={267}>EQ</Text>
      <Line x={644.6} y={882} w={1.2} h={70} /><Line x={754} y={882} w={1.2} h={70} />
      <Slider axis="x" x={699.5} y={881} run={90} wide={76} cap={[20, 71]} min={-1} max={1} reset={0} detent={0} value={m.xf} name="Crossfader" hint="Left is deck 1, right is deck 2" format={(v) => (v === 0 ? 'Centre' : `${pct(Math.abs(v))} deck ${v < 0 ? 1 : 2}`)} onChange={A.setXf} />
      <Line x={524} y={542} w={1} h={760} /><Line x={875} y={542} w={1} h={760} />
      <Text x={1285} y={157} size={11}>DJC INPULSE 300 MK2</Text>
    </>
  )
}

// ---- the line above the board --------------------------------------------------------------------

function DeckLine({ d }: { d: DeckId }) {
  const k = useStore((s) => s.decks[d])
  const t = k.track
  return (
    <div className="bl-deck" data-deck={d}>
      <b>{d + 1}</b>
      <span className="bl-title">{k.loading ? `Loading ${k.loading}` : t ? t.title : 'Empty'}</span>
      {t && <span className="num">{t.bpm ? (t.bpm * k.tempo).toFixed(1) : '--'} BPM</span>}
      {t && <Live className="num" read={() => '-' + clock(t.duration - (engine ? engine.position(d) : 0))} />}
      <Btn className="tiny" disabled={!t} label={`Sample deck ${d + 1}`} hint={`Put the ${fmtDiv(k.loopBeats)} beats playing now (or the running loop) on a sampler pad, then play them with the pads or keys 1 to 8`} onDown={() => void A.grabPart(d)}>Sample</Btn>
    </div>
  )
}
function Picked() {
  const t = useStore((s) => s.tracks.find((x) => x.id === s.selected[s.selected.length - 1]))
  const view = useStore((s) => s.view)
  const list = useStore((s) => (s.view.kind === 'playlist' ? s.playlists.find((p) => p.id === (s.view as { id: string }).id)?.name : null))
  const style = useStore((s) => s.settings.keyStyle)
  const lists = useStore((s) => s.browse === 'lists')
  const empty = useStore((s) => s.libraryReady && !s.tracks.length)
  const where = { all: 'All songs', favorites: 'Favorites', recent: 'Recently played', missing: 'Missing files', match: 'Suggested', tag: 'Tag', playlist: list ?? 'Playlist' }[view.kind]
  if (empty) return <span className="bl-pick">No songs yet. Open the software to add some.</span>
  return (
    <span className="bl-pick" aria-live="polite">
      <small className={lists ? 'on' : ''}>{where}</small>
      {t ? <span>{t.title}</span> : <span className="dim">Turn BROWSER to pick a song</span>}
      {t?.bpm && <span className="num">{t.bpm.toFixed(1)} {keyText(t.key, style)}</span>}
    </span>
  )
}

/** `remote`: shown on a linked iPad, where the windows and the sound are on the computer. */
export function Board({ remote = false }: { remote?: boolean }) {
  const win = useWin()
  const popup = useStore((s) => s.popup)
  const main = win === window && !remote
  const linked = useStore((s) => s.link.devices.length)
  const locked = useStore((s) => s.audio === 'locked')
  const output = useStore((s) => s.settings.output)
  const monitor = useStore((s) => s.mixer.monitor)
  useEffect(() => {
    const down = (e: KeyboardEvent) => e.key === 'Shift' && shiftKey(true)
    const up = (e: KeyboardEvent) => e.key === 'Shift' && shiftKey(false)
    const off = () => shiftKey(false)
    win.addEventListener('keydown', down)
    win.addEventListener('keyup', up)
    win.addEventListener('blur', off)
    return () => {
      off()
      win.removeEventListener('keydown', down)
      win.removeEventListener('keyup', up)
      win.removeEventListener('blur', off)
    }
  }, [win])
  const touch = win.matchMedia('(pointer: coarse)').matches
  const full = useFullscreen()
  // In full screen the board gets the room: the buttons about windows wait until you leave it.
  const windows = main && !full.on
  return (
    <div className={`board ${full.on ? 'full' : ''}`}>
      <header className="boardline">
        <DeckLine d={0} />
        <div className="bl-mid">
          {!locked ? <Picked /> : remote ? <span className="bl-pick">Click once in Crossfade on the computer to turn the sound on.</span> : <button className="unlock" onClick={() => void engine.resume()}>Tap to turn sound on</button>}
          <div className="row">
            {output === 'single' && (
              <Btn className="tiny" lit={monitor === 'cue'} color="#f2a23a" label="Speakers play" hint="With one output, your speakers can play either the mix or what the headphones would" onDown={() => A.patchMixer({ monitor: monitor === 'cue' ? 'master' : 'cue' })}>
                {monitor === 'cue' ? 'Hearing headphones' : 'Hearing mix'}
              </Btn>
            )}
            {windows && !popup && !touch && <button className="bl-open" onClick={() => openSecond('Crossfade software')}>Open software in a new window</button>}
            {windows && !popup && <button onClick={() => set({ screen: 'software' })}>Show software here</button>}
            {windows && popup && <button onClick={() => secondWindow()?.focus()}>Go to software window</button>}
            {windows && popup && <button onClick={closeSecond}>Close it</button>}
            {!remote && !touch && !full.on && <button onClick={() => set({ dialog: { kind: 'link' } })}>{linked ? `${linked} ${linked === 1 ? 'device' : 'devices'} connected` : 'Use an iPad or phone'}</button>}
            {!remote && full.can && <button onClick={full.toggle}>{full.on ? 'Exit full screen' : 'Full screen'}</button>}
          </div>
        </div>
        <DeckLine d={1} />
      </header>
      <div className="hw-fit">
        <div className="hw" role="group" aria-label="DJControl Inpulse 300 MK2">
          <Centre />
          <Strip d={0} />
          <Strip d={1} />
          <Deck d={0} />
          <Deck d={1} />
        </div>
      </div>
    </div>
  )
}
