/** Detail columns per second of audio. */
export const COLS = 300
/** Columns in the whole-track overview. */
export const OVERVIEW = 1600

export interface Waveform {
  /** interleaved low, mid, high peaks (0-255), COLS per second */
  detail: Uint8Array
  overview: Uint8Array
  duration: number
}

/** Peak level in three bands. One-pole-pair splits are enough for display and take well under a second. */
export function buildWaveform(x: Float32Array, sr: number): Waveform {
  const n = Math.ceil((x.length / sr) * COLS)
  const raw = new Float32Array(n * 3)
  const kl = 1 - Math.exp((-2 * Math.PI * 180) / sr)
  const kh = 1 - Math.exp((-2 * Math.PI * 2800) / sr)
  let a = 0, b = 0, c = 0, d = 0
  const max = [1e-6, 1e-6, 1e-6]
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    a += (v - a) * kl
    b += (a - b) * kl
    c += (v - c) * kh
    d += (c - d) * kh
    const p = Math.floor((i / sr) * COLS) * 3
    const lo = Math.abs(b), mi = Math.abs(d - b), hi = Math.abs(v - c)
    if (lo > raw[p]) raw[p] = lo
    if (mi > raw[p + 1]) raw[p + 1] = mi
    if (hi > raw[p + 2]) raw[p + 2] = hi
  }
  for (let i = 0; i < raw.length; i++) if (raw[i] > max[i % 3]) max[i % 3] = raw[i]
  const top = Math.max(max[0], max[1])
  const scale = [1 / top, 1 / top, 0.8 / Math.max(max[2], top * 0.85)]
  const detail = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) detail[i] = Math.round(255 * Math.pow(raw[i] * scale[i % 3], 0.85))
  const overview = new Uint8Array(OVERVIEW * 3)
  for (let i = 0; i < OVERVIEW; i++) {
    const from = Math.floor((i / OVERVIEW) * n)
    const to = Math.max(from + 1, Math.floor(((i + 1) / OVERVIEW) * n))
    for (let k = 0; k < 3; k++) {
      let s = 0
      for (let j = from; j < to; j++) s += (detail[j * 3 + k] ?? 0) ** 2
      overview[i * 3 + k] = Math.round(Math.min(255, Math.sqrt(s / (to - from)) * 1.25))
    }
  }
  return { detail, overview, duration: x.length / sr }
}
