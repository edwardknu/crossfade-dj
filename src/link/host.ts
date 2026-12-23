import type { Waveform } from '../analysis/waveform'
import type { DeckId } from '../engine/dsp/deckbank'
import { runHere, type Call } from '../state/actions'
import { engine } from '../state/audio'
import { calmly } from '../state/calm'
import { get, set, toast, useStore, type DeckState, type State } from '../state/store'
import { CODE_LENGTH, DirectHost, onWebsite, type Line } from './direct'
import { allowed, LINK_VERSION, packStatus, type Down, type Sent, type Turn, type Up } from './protocol'

/**
 * The computer's end of the link. A small relay beside the dev server passes messages between this page and the
 * devices. This page carries out what they touch and sends back what they need to draw.
 */
let ws: Line | null = null
let retry: ReturnType<typeof setTimeout> | undefined
let wanted = false

const patch = (p: Partial<State['link']>) => set((s) => ({ link: { ...s.link, ...p } }))

/** The relays on the internet can be watched by others, so a code used there is too long to guess. */
const codeLength = () => (onWebsite() ? CODE_LENGTH : 8)
/** Readable letters and digits only: no 0/O, 1/I/L. */
function newCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let out = ''
  const length = codeLength()
  while (out.length < length) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < abc.length * 8 && out.length < length) out += abc[b % abc.length]
  return out
}
const CODE = 'crossfade-dj.link'
function code(fresh = false) {
  let c = fresh ? null : localStorage.getItem(CODE)
  if (!c || !/^[A-Z2-9]+$/.test(c) || c.length !== codeLength()) localStorage.setItem(CODE, (c = newCode()))
  return c
}

export function startLink(fresh = false) {
  if (ws && !fresh) return
  stopLink()
  wanted = true
  sessionStorage.setItem(CODE, 'on')
  patch({ state: 'starting', code: code(fresh), error: undefined })
  connect()
}
export function stopLink() {
  wanted = false
  clearTimeout(retry)
  sessionStorage.removeItem(CODE)
  ws?.close()
  ws = null
  gone([...held.keys()])
  patch({ state: 'off', devices: [], urls: [] })
}
/** After a reload of this page, devices find their way back by themselves. */
export function resumeLink() {
  engine.onTick = tick
  setInterval(tick, 100)
  if (sessionStorage.getItem(CODE)) startLink()
}

function connect() {
  let opened = false
  const w: Line = onWebsite() ? new DirectHost() : (new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/__link`) as unknown as Line)
  ws = w
  w.onopen = () => w.send(JSON.stringify({ t: 'open', code: get().link.code }))
  w.onclose = () => {
    if (ws !== w) return
    ws = null
    gone([...held.keys()])
    if (!wanted) return
    if (!opened && get().link.state === 'error') return void (wanted = false)
    if (!opened && get().link.state === 'starting') {
      wanted = false
      return patch({ state: 'error', devices: [], error: 'This only works while Crossfade runs on this computer. Start it with the Crossfade shortcut and try again.' })
    }
    patch({ devices: [] })
    retry = setTimeout(connect, 1000)
  }
  w.onmessage = (e) => {
    const text = e.data
    if (text[0] !== '{') {
      // "id|message" from one device
      const cut = text.indexOf('|')
      return calmly(() => receive(text.slice(0, cut), JSON.parse(text.slice(cut + 1)) as Up))
    }
    const m = JSON.parse(text) as { t: 'opened'; urls: string[] } | { t: 'error'; text: string } | { t: 'join'; id: string; name: string } | { t: 'leave'; id: string }
    if (m.t === 'opened') {
      opened = true
      patch({ state: 'on', urls: m.urls })
    } else if (m.t === 'error') patch({ state: 'error', error: m.text })
    else if (m.t === 'join') {
      held.set(m.id, new Map())
      patch({ devices: [...get().link.devices.filter((d) => d.id !== m.id), { id: m.id, name: m.name }] })
      toast(`${m.name} connected.`, 'info', undefined, true)
      welcome(m.id)
    } else gone([m.id])
  }
}

const send = (to: string, m: Down) => ws?.readyState === 1 && ws.send(to + '|' + JSON.stringify(m))

// ---- what devices do ---------------------------------------------------------------------------

/** Things a device is holding down, with what lets go of them, in case it drops out. */
const held = new Map<string, Map<string, () => void>>()
let acks: Record<string, number> = {}

function gone(ids: string[]) {
  for (const id of ids) {
    held.get(id)?.forEach((letGo) => letGo())
    held.delete(id)
    delete acks[id]
  }
  patch({ devices: get().link.devices.filter((d) => !ids.includes(d.id)) })
}

function receive(id: string, m: Up) {
  const mine = held.get(id)
  if (!mine || !Array.isArray(m?.c) || !Number.isInteger(m.n)) return
  for (const c of m.c) {
    if (!allowed(c)) continue
    try {
      carryOut(c, mine)
    } catch (e) {
      console.error('Linked device:', c[0], e)
    }
  }
  acks[id] = m.n
}
function carryOut(c: Sent, mine: Map<string, () => void>) {
  if (c[0] === 'turn') {
    const t = c[1] as Turn
    if (t.t === 'scratchStart') mine.set('scratch' + t.d, () => engine.send({ t: 'scratchEnd', d: t.d }))
    if (t.t === 'scratchEnd') mine.delete('scratch' + t.d)
    return engine.send(t)
  }
  const [fn, d, x] = c as [Call, DeckId, number]
  if (fn === 'padDown') mine.set(`pad${d}${x}`, () => runHere('padUp', [d, x]))
  if (fn === 'padUp') mine.delete(`pad${d}${x}`)
  if (fn === 'cueDown') mine.set('cue' + d, () => runHere('cueUp', [d]))
  if (fn === 'cueUp') mine.delete('cue' + d)
  if (fn === 'bend') x ? mine.set('bend' + d, () => runHere('bend', [d, 0])) : mine.delete('bend' + d)
  runHere(fn, c.slice(1))
}

// ---- what devices see --------------------------------------------------------------------------

/** The song under the BROWSER knob. Devices don't need the rest of the library. */
const picked = (s: State) => s.tracks.find((t) => t.id === s.selected[s.selected.length - 1]) ?? s.tracks[0] ?? null
const noWave = (k: DeckState) => ({ ...k, wave: null })
const once = <A, B>(f: (a: A) => B) => {
  let a: A | undefined
  let b: B
  return (x: A) => (x === a ? b : ((a = x), (b = f(x))))
}
/** Each entry must return the same object while nothing in it has changed. */
const VIEW: Record<string, (s: State) => unknown> = {
  audio: (s) => s.audio, focus: (s) => s.focus, mixer: (s) => s.mixer, racks: (s) => s.racks, guide: (s) => s.guide, browse: (s) => s.browse, view: (s) => s.view,
  samples: (s) => s.samples, samplesPlaying: (s) => s.samplesPlaying, libraryReady: (s) => s.libraryReady, selected: (s) => s.selected, rec: (s) => s.rec,
  settings: (s) => s.settings, deck0: (s) => s.decks[0], deck1: (s) => s.decks[1], picked, playlists: (s) => s.playlists, toasts: (s) => s.toasts,
}
const PACK: Record<string, (x: never) => unknown> = {
  settings: (x: State['settings']) => ({ keyStyle: x.keyStyle, jogMode: x.jogMode, output: x.output }),
  deck0: once(noWave), deck1: once(noWave),
  playlists: (x: State['playlists']) => x.map((p) => ({ id: p.id, name: p.name })),
  toasts: (x: State['toasts']) => x.filter((t) => !t.here).map(({ id, text, kind }) => ({ id, text, kind })),
  selected: (x: string[]) => x.slice(-1),
}
const seen: Record<string, unknown> = {}
const pack = (k: string, v: unknown) => (PACK[k] ? PACK[k](v as never) : v)

function changes(): Record<string, unknown> | undefined {
  const s = get()
  let out: Record<string, unknown> | undefined
  for (const k in VIEW) {
    const v = VIEW[k](s)
    if (seen[k] === v) continue
    seen[k] = v
    ;(out ??= {})[k] = pack(k, v)
  }
  return out
}
function welcome(id: string) {
  const s = get()
  send(id, { v: LINK_VERSION, s: Object.fromEntries(Object.keys(VIEW).map((k) => [k, pack(k, VIEW[k](s))])) })
  for (const d of [0, 1] as const) queueWave(d, id)
}

// Waveforms are big, so they go in small pieces between the readings and never hold up a control.
const PIECE = 24_576
let waves: { to: string; d: DeckId; id: string; w: Waveform; at: number }[] = []
const sentWave: [Waveform | null, Waveform | null] = [null, null]
function queueWave(d: DeckId, to: string) {
  const { track, wave } = get().decks[d]
  if (to === '*') waves = waves.filter((x) => x.d !== d)
  if (track && wave) waves.push({ to, d, id: track.id, w: wave, at: 0 })
}
function nextPiece() {
  const j = waves[0]
  if (!j) return
  const a = j.w.overview, b = j.w.detail
  const total = a.length + b.length
  const end = Math.min(total, j.at + PIECE)
  const buf = new Uint8Array(end - j.at)
  if (j.at < a.length) buf.set(a.subarray(j.at, Math.min(a.length, end)))
  if (end > a.length) buf.set(b.subarray(Math.max(0, j.at - a.length), end - a.length), Math.max(0, a.length - j.at))
  send(j.to, { w: { d: j.d, id: j.id, dur: j.w.duration, size: [a.length, b.length], at: j.at, data: btoa(String.fromCharCode(...buf)) } })
  j.at = end
  if (end >= total) waves.shift()
}

let lastE = ''
let lastAt = 0
/** Runs on every report from the audio thread, about 57 times a second, even while this window is covered. */
function tick() {
  if (!ws || ws.readyState !== 1 || !held.size) return
  const now = performance.now()
  if (now - lastAt < 8) return
  const e = {
    leader: engine.leader, p: [engine.position(0), engine.position(1)] as [number, number], st: [packStatus(engine.status[0]), packStatus(engine.status[1])] as never,
    lv: engine.levels,
  }
  const m: Down = {}
  const s = changes()
  if (s) m.s = s
  if (Object.keys(acks).length) m.ack = acks
  acks = {}
  const sig = JSON.stringify(e)
  if (sig !== lastE || now - lastAt > 250) m.e = { time: performance.now() / 1000, ...e }
  if (m.s || m.ack || m.e) {
    lastE = sig
    lastAt = now
    send('*', m)
  }
  for (const d of [0, 1] as const) {
    const w = get().decks[d].wave
    if (w === sentWave[d]) continue
    sentWave[d] = w
    queueWave(d, '*')
  }
  nextPiece()
}

export const linked = () => useStore((s) => s.link.devices.length)
