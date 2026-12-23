/**
 * Generates original practice tracks, so there is something to mix before any
 * music has been imported. Also the ground truth for the tempo, grid and key tests.
 */
export interface SongSpec {
  title: string
  bpm: number
  /** semitones above C; the song is in natural minor */
  root: number
  bars: number
  style: 'house' | 'techno' | 'breaks'
  /** silence before the first beat, in seconds */
  lead?: number
}

export const PRACTICE: SongSpec[] = [
  { title: 'Practice House', bpm: 122, root: 9, bars: 80, style: 'house' },
  { title: 'Practice Techno', bpm: 128, root: 4, bars: 80, style: 'techno', lead: 0.21 },
  { title: 'Practice Breaks', bpm: 126, root: 9, bars: 72, style: 'breaks', lead: 0.08 },
]

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12)
export function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) | 0
    return (seed >>> 0) / 4294967296
  }
}

class Mix {
  L: Float32Array
  R: Float32Array
  constructor(readonly sr: number, sec: number) {
    this.L = new Float32Array(Math.ceil(sec * sr))
    this.R = new Float32Array(this.L.length)
  }
  add(t: number, v: Float32Array, g = 1, pan = 0) {
    const o = Math.round(t * this.sr)
    const gl = g * Math.min(1, 1 - pan)
    const gr = g * Math.min(1, 1 + pan)
    for (let i = 0; i < v.length && o + i < this.L.length; i++) {
      this.L[o + i] += v[i] * gl
      this.R[o + i] += v[i] * gr
    }
  }
}

export const make = (sr: number, sec: number, f: (t: number, i: number) => number) => {
  const o = new Float32Array(Math.ceil(sec * sr))
  for (let i = 0; i < o.length; i++) o[i] = f(i / sr, i)
  return o
}

export const drums = {
  kick: (sr: number, punch = 1) => {
    let ph = 0
    return make(sr, 0.32, (t) => {
      ph += (2 * Math.PI * (48 + 150 * punch * Math.exp(-t * 38))) / sr
      return Math.sin(ph) * Math.exp(-t * 9) * Math.min(1, (0.32 - t) * 40) + Math.exp(-t * 500) * 0.4
    })
  },
  hat: (sr: number, open = false) => {
    const r = rng(open ? 5 : 3)
    let a = 0, b = 0
    return make(sr, open ? 0.24 : 0.05, (t) => {
      const w = r() * 2 - 1
      const h = w - a
      a = w
      const y = h - b
      b = h
      return y * 0.35 * Math.exp(-t * (open ? 14 : 80))
    })
  },
  clap: (sr: number) => {
    const r = rng(9)
    let l = 0, h = 0
    return make(sr, 0.22, (t) => {
      const w = r() * 2 - 1
      l += (w - l) * 0.32
      h += (l - h) * 0.12
      const burst = t < 0.03 ? Math.exp(-((t * 1000) % 10) * 0.35) : Math.exp(-(t - 0.03) * 20)
      return (l - h) * 1.3 * burst
    })
  },
  snare: (sr: number) => {
    const r = rng(11)
    return make(sr, 0.2, (t) => (r() * 2 - 1) * 0.5 * Math.exp(-t * 22) + Math.sin(2 * Math.PI * 190 * t) * 0.6 * Math.exp(-t * 28))
  },
}

export function saw(ph: number) {
  return 2 * (ph - Math.floor(ph + 0.5))
}

function note(sr: number, freqs: number[], sec: number, o: { cut: number; env: number; q?: number; att?: number; rel?: number; det?: number }) {
  const ph = freqs.flatMap(() => [0, 0.37])
  let l = 0, b = 0
  const q = 1 / (o.q ?? 1)
  return make(sr, sec, (t) => {
    let v = 0
    freqs.forEach((f, i) => {
      ph[i * 2] += (f * (1 + (o.det ?? 0))) / sr
      ph[i * 2 + 1] += (f * (1 - (o.det ?? 0))) / sr
      v += saw(ph[i * 2]) + saw(ph[i * 2 + 1])
    })
    v /= freqs.length * 2
    const g = 2 * Math.sin((Math.PI * Math.min(sr / 7, o.cut + o.env * Math.exp(-t * 9))) / sr)
    l += g * b
    const h = v - l - q * b
    b += g * h
    return l * Math.min(1, t / (o.att ?? 0.004)) * Math.min(1, (sec - t) / (o.rel ?? 0.03))
  })
}

export function renderSong(s: SongSpec, sr = 44100): Float32Array[] {
  const beat = 60 / s.bpm
  const lead = s.lead ?? 0
  const m = new Mix(sr, lead + s.bars * 4 * beat + 1)
  const kick = drums.kick(sr, s.style === 'techno' ? 1.3 : 1)
  const hat = drums.hat(sr), open = drums.hat(sr, true), clap = drums.clap(sr), snare = drums.snare(sr)
  // i, VI, III, VII in natural minor: one chord a bar.
  const prog = s.style === 'techno' ? [0, 0, 0, -4] : [0, -4, 3, -2]
  const triad = (d: number) => (d === 0 ? [0, 3, 7] : [0, 4, 7]).map((x) => x + d)
  const bassAt = 36 + (s.root > 7 ? s.root - 12 : s.root)
  const cache = new Map<string, Float32Array>()
  const memo = (k: string, f: () => Float32Array) => cache.get(k) ?? (cache.set(k, f()), cache.get(k)!)
  for (let bar = 0; bar < s.bars; bar++) {
    const t0 = lead + bar * 4 * beat
    const sec = Math.floor((bar / s.bars) * 10) // 0-1 intro, 2-4 main, 5 break, 6-8 main, 9 outro
    const full = (sec >= 2 && sec <= 4) || (sec >= 6 && sec <= 8)
    const brk = sec === 5
    const deg = prog[bar % 4]
    const chord = triad(deg)
    for (let b = 0; b < 4; b++) {
      const t = t0 + b * beat
      if (s.style === 'breaks') {
        if (!brk) {
          if (b === 0) m.add(t, kick, 0.8), m.add(t + beat * 0.75, kick, 0.55)
          if (b === 2) m.add(t + beat * 0.5, kick, 0.75)
          if (b % 2 === 1) m.add(t, snare, 0.55)
          if (b === 3) m.add(t + beat * 0.75, snare, 0.16)
        }
      } else if (!brk) m.add(t, kick, 0.85)
      if (s.style !== 'breaks' && b % 2 === 1 && (full || sec === 1)) m.add(t, clap, 0.6, 0.05)
      if (sec > 0) m.add(t + beat / 2, open, s.style === 'breaks' ? 0.25 : 0.5, 0.15)
      for (let q = 0; q < 4; q++) if (!brk || q % 2 === 0) m.add(t + (q * beat) / 4, hat, 0.16 + 0.14 * (q === 0 ? 1 : 0), -0.2)
      // Bass
      if (full || sec === 1 || sec === 9) {
        const pat = s.style === 'techno' ? [1, 2, 3] : s.style === 'house' ? [2, 3] : b % 2 ? [2] : [0, 3]
        for (const q of pat) {
          const oct = s.style === 'house' && q === 3 ? 12 : 0
          m.add(t + (q * beat) / 4, memo(`b${deg}${oct}`, () => note(sr, [mtof(bassAt + deg + oct)], beat * 0.23, { cut: 180, env: 700, q: 1.3 })), 0.75)
        }
      }
    }
    // Harmony
    if (full || brk) {
      const stab = memo(`s${deg}`, () => note(sr, chord.map((c) => mtof(60 + s.root - (s.root > 6 ? 12 : 0) + c)), beat * 0.45, { cut: 500, env: 2400, q: 1.4, det: 0.004, rel: 0.12 }))
      const hits = s.style === 'house' ? [0, 1.5, 2.5, 3.25] : s.style === 'techno' ? [0.75, 2.75] : [0.5, 1.5, 3]
      hits.forEach((h, i) => m.add(t0 + h * beat, stab, brk ? 0.22 : 0.4, i % 2 ? 0.3 : -0.3))
    }
    if (brk || (s.style === 'breaks' && full) || sec === 8) {
      const pad = memo(`p${deg}`, () => note(sr, [...chord, chord[0] + 12].map((c) => mtof(48 + s.root - (s.root > 6 ? 12 : 0) + c)), beat * 4, { cut: 900, env: 0, det: 0.006, att: 0.25, rel: 0.25 }))
      m.add(t0, pad, 0.4)
    }
  }
  let p = 0
  for (const c of [m.L, m.R]) for (const v of c) p = Math.max(p, Math.abs(v))
  const g = 0.89 / p
  for (const c of [m.L, m.R]) for (let i = 0; i < c.length; i++) c[i] *= g
  return [m.L, m.R]
}
