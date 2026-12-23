import { Pcm } from '../src/engine/dsp/deck'
import { DeckBank } from '../src/engine/dsp/deckbank'

export const SR = 44100
export const toPcm = (x: Float32Array[]) => x.map((c) => Int16Array.from(c, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)))
export const sine = (hz: number, sec: number, amp = 0.5) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR))

/** One-sample clicks on every beat, downbeats louder. */
export function clicks(bpm: number, sec: number, first = 0) {
  const x = new Float32Array(Math.round(sec * SR))
  for (let b = 0; ; b++) {
    const i = Math.round((first + (b * 60) / bpm) * SR)
    if (i >= x.length) break
    for (let k = 0; k < 40; k++) if (i + k < x.length) x[i + k] = (b % 4 === 0 ? 0.9 : 0.5) * (1 - k / 40)
  }
  return x
}

export function makeBank() {
  const bank = new DeckBank(SR)
  const run = (sec: number, each?: (block: number) => void) => {
    const n = Math.round((sec * SR) / 128)
    const out = [0, 1].map(() => [new Float32Array(n * 128), new Float32Array(n * 128)])
    for (let b = 0; b < n; b++) {
      each?.(b)
      const o = out.map((d) => d.map((c) => c.subarray(b * 128, b * 128 + 128)))
      bank.process(o, 128)
    }
    return out.map((d) => d[0])
  }
  return { bank, run }
}
export const load = (bank: DeckBank, d: 0 | 1, x: Float32Array, grid: { bpm: number; anchor: number } | null) =>
  bank.handle({ t: 'load', d, channels: toPcm([x]), gain: 1, grid })

export const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] ** 2
  return Math.sqrt(s / (b - a))
}
/** Largest step between neighbouring samples: a click detector. */
export const maxStep = (x: Float32Array, a = 0, b = x.length) => {
  let m = 0
  for (let i = a + 1; i < b; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]))
  return m
}
export const onsets = (x: Float32Array, thr = 0.3) => {
  const o: number[] = []
  let last = -1e9
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > thr && i - last > 2000) o.push((last = i) / SR)
  return o
}
/** Dominant frequency from rising zero crossings. */
export const pitch = (x: Float32Array, a: number, b: number) => {
  const c: number[] = []
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) c.push(i - 1 + -x[i - 1] / (x[i] - x[i - 1]))
  return ((c.length - 1) * SR) / (c[c.length - 1] - c[0])
}
export { Pcm }
