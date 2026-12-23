import type { DeckStatus } from '../engine/dsp/deck'
import type { DeckId } from '../engine/dsp/deckbank'
import type { AudioEngine } from '../engine/engine'
import { clamp } from '../engine/mixer'
import { far, runHere, type Call } from '../state/actions'
import { setEngine } from '../state/audio'
import { calmly } from '../state/calm'
import { get, patchDeck, set, type DeckState, type State } from '../state/store'
import { BLOCKED, canConnect, direct, DirectDevice, type Line } from './direct'
import { LINK_VERSION, unpackStatus, type Down, type Readings, type Sent, type Turn, type Up, type WavePart } from './protocol'

/** The iPad's or phone's end of the link. */
export type LinkState = 'connecting' | 'on' | 'away' | 'refused' | 'old' | 'blocked' | 'unable'

const idle = (): DeckStatus => ({ loaded: false, playing: false, pos: 0, rate: 0, tempo: 1, loopOn: false, loopStart: 0, loopEnd: 0, scratching: false, slipPos: NaN, synced: false, phaseMs: NaN })

/** Looks like the sound engine to the interface, but only repeats what the computer's engine reports. */
class FarEngine {
  status: [DeckStatus, DeckStatus] = [idle(), idle()]
  leader: DeckId = 0
  levels: Readings['lv'] = { master: [0, 0], ch: [[0, 0], [0, 0]], reduction: 1 }
  private p: [number, number] = [0, 0]
  private at = 0
  private lag = Infinity
  take(e: Readings) {
    const off = performance.now() / 1000 - e.time
    // The quickest message shows the true difference between the two clocks; later ones were only delayed.
    this.lag = off < this.lag ? off : this.lag + (off - this.lag) * 0.002
    this.at = e.time
    this.status = [unpackStatus(e.st[0]), unpackStatus(e.st[1])]
    this.p = e.p
    this.leader = e.leader
    this.levels = e.lv
  }
  position(d: DeckId, slip = false): number {
    const s = this.status[d]
    const base = slip && !Number.isNaN(s.slipPos) ? s.slipPos : this.p[d]
    if (!s.rate) return base
    let p = base + (slip ? s.tempo : s.rate) * clamp(performance.now() / 1000 - this.lag - this.at, 0, 0.25)
    if (!slip && s.loopOn && base >= s.loopStart && base < s.loopEnd) {
      const len = s.loopEnd - s.loopStart
      p = s.loopStart + ((((p - s.loopStart) % len) + len) % len)
    }
    return p
  }
  send(c: Turn) {
    queue('turn', [c])
  }
  resume = async () => {}
}
const engine = new FarEngine()

// ---- sending -----------------------------------------------------------------------------------

/** Shown at once here, without waiting for the computer. */
const EARLY: Partial<Record<Call, (...a: never[]) => void>> = {
  setTempo: (d: DeckId, v: number) => patchDeck(d, { tempo: clamp(v, Math.max(0.05, 1 - get().decks[d].range), 1 + get().decks[d].range), synced: false }),
}
for (const fn of ['patchMixer', 'setTrim', 'setFilter', 'setFader', 'setEq', 'setXf', 'togglePfl', 'setRack', 'setMacro'] as const) EARLY[fn] = (...a: unknown[]) => void runHere(fn, a)
/** Only the newest value matters. */
const LATEST = new Set<string>(['setTrim', 'setFilter', 'setFader', 'setEq', 'setXf', 'setMacro', 'setTempo'])

let ws: Line | null = null
let out: Sent[] = []
let n = 0
let lastSend = 0
let timer = 0
/** early changes the computer has not confirmed yet */
let waiting: { n: number; fn: Call; args: unknown[] }[] = []

function flush() {
  clearTimeout(timer)
  timer = 0
  if (!out.length || ws?.readyState !== 1) return
  ws.send(JSON.stringify({ n: ++n, c: out } satisfies Up))
  out = []
  lastSend = performance.now()
}
function queue(fn: Call | 'turn', args: unknown[]) {
  if (ws?.readyState !== 1 || state !== 'on') return
  const early = fn !== 'turn' && EARLY[fn]
  if (early) {
    early(...(args as never[]))
    const same = LATEST.has(fn) ? waiting.findIndex((w) => w.n === n + 1 && w.fn === fn && w.args.slice(0, -1).join() === args.slice(0, -1).join()) : -1
    if (same >= 0) waiting[same].args = args
    else waiting.push({ n: n + 1, fn: fn as Call, args })
  }
  // Small movements that pile up between two messages are joined together.
  const last = out[out.length - 1]
  if (fn === 'turn' && (args[0] as Turn).t === 'scratchMove') {
    const t = args[0] as Extract<Turn, { v: number }>
    const p = last?.[0] === 'turn' ? (last[1] as Turn) : null
    if (p?.t === 'scratchMove' && p.d === t.d) p.v += t.v
    else out.push(['turn', { ...t }])
  } else if (fn === 'moveLoopPoint' && last?.[0] === fn && last[1] === args[0]) last[2] = (last[2] as number) + (args[1] as number)
  else {
    const i = LATEST.has(fn) ? out.findIndex((o) => o[0] === fn && o.slice(1, -1).join() === args.slice(0, -1).join()) : -1
    if (i >= 0) out[i] = [fn, ...args] as Sent
    else out.push([fn, ...args] as Sent)
    if (!LATEST.has(fn) && fn !== 'patchMixer' && fn !== 'setRack') return flush()
  }
  const rest = 10 - (performance.now() - lastSend)
  if (rest <= 0) flush()
  else timer ||= window.setTimeout(flush, rest)
}

// ---- receiving ---------------------------------------------------------------------------------

const waves: [{ id: string; w: DeckState['wave'] } | null, { id: string; w: DeckState['wave'] } | null] = [null, null]
const parts: [{ id: string; buf: Uint8Array; dur: number } | null, { id: string; buf: Uint8Array; dur: number } | null] = [null, null]
/** the computer's own version of everything, without early changes */
const base: Partial<State> = {}

const withWave = (d: DeckId, k: DeckState): DeckState => ({ ...k, wave: k.track && waves[d]?.id === k.track.id ? waves[d]!.w : null })

function takeState(s: Record<string, unknown>) {
  const { deck0, deck1, picked, settings, ...plain } = s as Record<string, never>
  Object.assign(base, plain)
  if ('deck0' in s || 'deck1' in s) {
    const now = base.decks ?? get().decks
    base.decks = [deck0 ? withWave(0, deck0) : now[0], deck1 ? withWave(1, deck1) : now[1]]
  }
  if ('picked' in s) base.tracks = picked ? [picked] : []
  if (settings) base.settings = { ...get().settings, ...(settings as object) }
}
function takeWave(w: WavePart) {
  if (w.at === 0) parts[w.d] = { id: w.id, buf: new Uint8Array(w.size[0] + w.size[1]), dur: w.dur }
  const p = parts[w.d]
  if (!p || p.id !== w.id) return
  const bin = atob(w.data)
  for (let i = 0; i < bin.length; i++) p.buf[w.at + i] = bin.charCodeAt(i)
  if (w.at + bin.length < p.buf.length) return
  waves[w.d] = { id: w.id, w: { overview: p.buf.slice(0, w.size[0]), detail: p.buf.slice(w.size[0]), duration: w.dur } }
  parts[w.d] = null
  if (base.decks) base.decks = [withWave(0, base.decks[0]), withWave(1, base.decks[1])]
}

function receive(m: Down) {
  if (m.v !== undefined) {
    if (m.v !== LINK_VERSION) return change('old')
    waiting = []
    out = []
    change('on')
  }
  if (m.e) engine.take(m.e)
  if (m.s) takeState(m.s)
  if (m.w) takeWave(m.w)
  const ack = m.ack?.[me]
  if (ack !== undefined) waiting = waiting.filter((w) => w.n > ack)
  if (!m.s && !m.w && (ack === undefined || waiting.length)) return
  // The computer's version, with whatever it has not heard about yet done again on top.
  calmly(() => {
    set(base)
    for (const w of waiting) EARLY[w.fn]!(...(w.args as never[]))
  })
}

// ---- connection --------------------------------------------------------------------------------

let state: LinkState = 'connecting'
let me = ''
const listeners = new Set<() => void>()
const change = (s: LinkState) => {
  if (s === state) return
  state = s
  listeners.forEach((f) => f())
  void stayAwake()
}
/** Only secure pages may keep the screen on, so this works on the website and not on a plain home-network address. */
let awake: { released: boolean } | null = null
async function stayAwake() {
  if (state !== 'on' || document.visibilityState !== 'visible' || (awake && !awake.released)) return
  awake = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null
}
export const linkState = { get: () => state, subscribe: (f: () => void) => (listeners.add(f), () => void listeners.delete(f)) }

const KEY = 'crossfade-dj.code'
export const isPhone = () => Math.min(screen.width, screen.height) < 600
const kind = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0 ? 'iPad' : /Android/.test(navigator.userAgent) ? (isPhone() ? 'Android phone' : 'Android tablet') : 'Another computer')

let lastHeard = 0
export function startClient(given?: string) {
  setEngine(engine as unknown as AudioEngine)
  far.call = queue
  const code = (given ?? (location.hash.slice(1) || localStorage.getItem(KEY) || '')).toUpperCase().replace(/[^A-Z0-9]/g, '')
  connect(code)
  // A sleeping device or lost Wi-Fi often says nothing at all, so silence counts as gone.
  setInterval(() => ws?.readyState === 1 && state === 'on' && performance.now() - lastHeard > 2500 && ws.close(), 500)
  for (const ev of ['visibilitychange', 'pointerup']) document.addEventListener(ev, () => void stayAwake())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && (!ws || ws.readyState > 1) && state !== 'refused' && connect(code))
}
function connect(code: string) {
  if (!code) return change('refused')
  if (direct() && !canConnect()) return change('unable')
  if (ws && ws.readyState <= 1) return
  const w: Line = direct() ? new DirectDevice(code) : (new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/link`) as unknown as Line)
  ws = w
  w.onopen = () => {
    n = 0
    w.send(JSON.stringify({ code, name: kind() }))
  }
  w.onmessage = (e: MessageEvent<string>) => {
    lastHeard = performance.now()
    const m = JSON.parse(e.data) as Down & { id?: string; away?: boolean }
    if (m.id) {
      me = m.id
      try {
        localStorage.setItem(KEY, code)
      } catch {
        /* private browsing: the address still has the code */
      }
    } else if (m.away) change('away')
    else receive(m)
  }
  w.onclose = (e) => {
    if (ws !== w) return
    ws = null
    waiting = []
    if (e.code === 4001) return change('refused')
    if (state === 'old') return
    change(e.code === BLOCKED || state === 'blocked' ? 'blocked' : state === 'connecting' ? 'connecting' : 'away')
    setTimeout(() => !ws && document.visibilityState === 'visible' && connect(code), 700)
  }
}
