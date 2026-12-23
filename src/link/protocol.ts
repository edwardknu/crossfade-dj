import { CALLS, type Call } from '../state/actions'
import type { DeckId } from '../engine/dsp/deckbank'
import type { DeckStatus } from '../engine/dsp/deck'
import { defaultMixer, PAD_MODES } from '../state/store'

/** Raised when the two sides can no longer understand each other. */
export const LINK_VERSION = 1

/** Jog wheel movements go straight to the deck, not through a control. */
export type Turn = { t: 'seek'; d: DeckId; pos: number } | { t: 'scratchStart'; d: DeckId } | { t: 'scratchMove'; d: DeckId; v: number } | { t: 'scratchEnd'; d: DeckId }
export type Sent = [fn: Call, ...args: unknown[]] | ['turn', Turn]

/** Device to computer: numbered calls. The computer answers with the last number it has carried out. */
export interface Up {
  n: number
  c: Sent[]
}
/** Engine readings. `p` is the position being heard on each deck. */
export interface Readings {
  time: number
  leader: 0 | 1
  p: [number, number]
  st: [DeckStatus, DeckStatus]
  lv: { master: [number, number]; ch: [[number, number], [number, number]]; reduction: number }
}
export interface WavePart {
  d: 0 | 1
  id: string
  dur: number
  /** bytes in the overview, then in the detail; both follow each other */
  size: [number, number]
  at: number
  data: string
}
/** Computer to devices. */
export interface Down {
  v?: number
  ack?: Record<string, number>
  s?: Record<string, unknown>
  e?: Readings
  w?: WavePart
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const int = (x: unknown, max: number) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max
const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const MIXER = defaultMixer()
const single = ['master', 'phones', 'cueMix', 'monitor'] as const
const check: Record<(typeof CALLS)[Call][number], (x: unknown) => boolean> = {
  deck: (x) => x === 0 || x === 1,
  num,
  bool: (x) => typeof x === 'boolean',
  pad: (x) => int(x, 7),
  band: (x) => int(x, 2),
  slot: (x) => int(x, 2),
  dir: (x) => x === 1 || x === -1,
  half: (x) => x === 0.5 || x === 2,
  mode: (x) => (PAD_MODES as readonly unknown[]).includes(x),
  opt: (x) => x === 'keylock' || x === 'quantize' || x === 'slip',
  end: (x) => x === 'in' || x === 'out',
  mixer: (x) => obj(x) && Object.entries(x).every(([k, v]) => (single as readonly string[]).includes(k) && (k === 'monitor' ? v === 'master' || v === 'cue' : num(v) && typeof MIXER[k as 'master'] === 'number' && v >= 0 && v <= 1)),
  deckbits: (x) => obj(x) && Object.entries(x).every(([k, v]) => (k === 'vinyl' && typeof v === 'boolean') || (k === 'sliceBeats' && [4, 8, 16, 32].includes(v as number))),
  rack: (x) => obj(x) && Object.entries(x).every(([k, v]) => k === 'depth' && num(v) && v >= 0 && v <= 1),
}
const isTurn = (x: unknown): x is Turn =>
  obj(x) && check.deck(x.d) && (x.t === 'scratchStart' || x.t === 'scratchEnd' || (x.t === 'scratchMove' && num(x.v)) || (x.t === 'seek' && num(x.pos)))

/** True for calls a device is allowed to make, with sensible values. */
export function allowed(c: unknown): c is Sent {
  if (!Array.isArray(c)) return false
  const [fn, ...args] = c
  if (fn === 'turn') return args.length === 1 && isTurn(args[0])
  if (typeof fn !== 'string' || !Object.hasOwn(CALLS, fn)) return false
  const kinds = CALLS[fn as Call]
  return args.length === kinds.length && kinds.every((k, i) => check[k](args[i]))
}

// "Not a number" means "none" for these two, and JSON has no way to write it.
export const packStatus = (s: DeckStatus) => ({ ...s, slipPos: Number.isNaN(s.slipPos) ? null : s.slipPos, phaseMs: Number.isNaN(s.phaseMs) ? null : s.phaseMs }) as unknown as DeckStatus
export const unpackStatus = (s: DeckStatus): DeckStatus => ({ ...s, slipPos: s.slipPos ?? NaN, phaseMs: s.phaseMs ?? NaN })

export interface LinkInfo {
  state: 'off' | 'starting' | 'on' | 'error'
  error?: string
  code: string
  /** full addresses to open on the device, the most likely one first */
  urls: string[]
  devices: { id: string; name: string }[]
}
