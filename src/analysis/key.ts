import { FFT, hann } from './fft'

/** 0-11 = C..B major, 12-23 = C..B minor */
export type KeyIndex = number

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const MINOR = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10]

export const keyName = (k: KeyIndex) => (k < 12 ? NAMES[k] : MINOR[k - 12] + 'm')
export const camelot = (k: KeyIndex) => (k < 12 ? CAMELOT_MAJOR[k] + 'B' : CAMELOT_MINOR[k - 12] + 'A')
const wheel = (k: KeyIndex) => (k < 12 ? CAMELOT_MAJOR[k] : CAMELOT_MINOR[k - 12])
/** The same wheel in Open Key notation, as DJUCED shows it: 1d is C major, 1m is A minor. */
export const openKey = (k: KeyIndex) => (((wheel(k) + 4) % 12) + 1) + (k < 12 ? 'd' : 'm')
/** Neighbours on the wheel get neighbouring colours, so songs that mix well look alike. */
export const keyColor = (k: KeyIndex) => {
  const hue = (((20 - 30 * (((wheel(k) + 4) % 12) - 9)) % 360) + 360) % 360
  // Blues and purples look darker than the rest, so they are lightened to stay readable.
  return `hsl(${hue} 88% ${hue >= 200 && hue <= 300 ? 74 : 62}%)`
}
/** Sort order that keeps harmonically close keys together (1A, 1B, 2A...). */
export const camelotOrder = (k: KeyIndex) => (k < 12 ? CAMELOT_MAJOR[k] * 2 + 1 : CAMELOT_MINOR[k - 12] * 2)

/** Same key, relative major/minor, or one step round the wheel: the classic safe mixes. */
export function keysCompatible(a: KeyIndex, b: KeyIndex) {
  const num = (k: number) => (k < 12 ? CAMELOT_MAJOR[k] : CAMELOT_MINOR[k - 12])
  const d = Math.abs(num(a) - num(b))
  const same = a < 12 === b < 12
  return d === 0 || (same && (d === 1 || d === 11))
}

export function parseKey(s: string): KeyIndex | null {
  const t = s.trim()
  const c = /^(\d{1,2})\s*([ABab])$/.exec(t)
  if (c) {
    const list = c[2].toUpperCase() === 'B' ? CAMELOT_MAJOR : CAMELOT_MINOR
    const i = list.indexOf(+c[1])
    return i < 0 ? null : i + (c[2].toUpperCase() === 'B' ? 0 : 12)
  }
  const m = /^([A-Ga-g])([#b♯♭]?)\s*(m|min|minor|maj|major)?$/.exec(t)
  if (!m) return null
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()]!
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] ? -1 : 0
  return ((base + acc + 12) % 12) + (m[3]?.toLowerCase().startsWith('m') && !m[3].toLowerCase().startsWith('maj') ? 12 : 0)
}

// Key profiles tuned for electronic and popular music (Sha'ath, 2011).
const MAJ = [6.6, 2.0, 3.5, 2.3, 4.6, 4.0, 2.5, 5.2, 2.4, 3.7, 2.3, 3.4]
const MIN = [6.5, 2.7, 3.5, 5.4, 2.6, 3.5, 2.5, 5.2, 4.0, 2.7, 4.3, 3.2]

export function chroma(x: Float32Array, sr: number): Float64Array {
  const dec = Math.max(1, Math.floor(sr / 11025))
  const dsr = sr / dec
  const N = 8192
  const fft = new FFT(N)
  const win = hann(N)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const out = new Float64Array(12)
  const total = Math.floor(x.length / dec)
  const hop = Math.max(N / 2, Math.floor(total / 700)) // cap the work on long tracks
  // Map bins to pitch classes with a narrow bell around each semitone.
  const map: { k: number; pc: number; w: number }[] = []
  for (let k = 2; k < N / 2; k++) {
    const f = (k * dsr) / N
    if (f < 55 || f > 2100) continue
    const p = 69 + 12 * Math.log2(f / 440)
    const near = Math.round(p)
    const w = Math.exp(-0.5 * ((p - near) / 0.22) ** 2) * (f > 1000 ? 1000 / f : 1)
    if (w > 0.05) map.push({ k, pc: ((near % 12) + 12) % 12, w })
  }
  const frame = new Float64Array(12)
  for (let o = 0; o + N <= total; o += hop) {
    for (let i = 0; i < N; i++) {
      let v = 0
      const s = (o + i) * dec
      for (let j = 0; j < dec; j++) v += x[s + j]
      re[i] = (v / dec) * win[i]
      im[i] = 0
    }
    fft.run(re, im)
    frame.fill(0)
    let sum = 0
    for (const { k, pc, w } of map) {
      const m = Math.sqrt(Math.hypot(re[k], im[k])) * w
      frame[pc] += m
      sum += m
    }
    if (sum > 1) for (let i = 0; i < 12; i++) out[i] += frame[i] / Math.sqrt(sum)
  }
  return out
}

export function detectKey(x: Float32Array, sr: number): KeyIndex | null {
  const c = chroma(x, sr)
  if (c.every((v) => v === 0)) return null
  const corr = (p: number[], rot: number) => {
    let ma = 0, mb = 0
    for (let i = 0; i < 12; i++) (ma += c[i] / 12), (mb += p[i] / 12)
    let n = 0, a = 0, b = 0
    for (let i = 0; i < 12; i++) {
      const u = c[(i + rot) % 12] - ma
      const v = p[i] - mb
      n += u * v
      a += u * u
      b += v * v
    }
    return n / Math.sqrt(a * b || 1)
  }
  let best = 0, bs = -Infinity
  for (let k = 0; k < 24; k++) {
    const s = corr(k < 12 ? MAJ : MIN, k % 12)
    if (s > bs) (bs = s), (best = k)
  }
  return best
}
