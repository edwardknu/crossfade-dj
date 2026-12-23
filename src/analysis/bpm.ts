import { FFT, hann } from './fft'
import type { Grid } from '../engine/dsp/grid'

export interface BpmResult extends Grid {
  /** 0..1: how consistently the track's hits line up with the grid */
  confidence: number
}

export interface BpmRange {
  min: number
  max: number
}

const N = 1024
const HOP = 256

/** Spectral-flux onset strength in three bands (low, mid, high), one value per HOP samples. */
export function onsetEnvelopes(x: Float32Array, sr: number) {
  const fft = new FFT(N)
  const win = hann(N)
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1)
  const bands = [0, 1, 2].map(() => new Float32Array(frames))
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const half = N / 2
  let pa = new Float64Array(half + 1)
  let pb = new Float64Array(half + 1)
  const bin = (hz: number) => Math.round((hz * N) / sr)
  const edges = [1, bin(200), bin(2500), Math.min(half, bin(12000))]
  const mag = (k: number) => {
    const j = (N - k) % N
    // Two real frames packed into one complex FFT: separate them again.
    const ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2
    const br = (im[k] + im[j]) / 2, bi = (re[j] - re[k]) / 2
    return [Math.log1p(60 * Math.hypot(ar, ai) / half), Math.log1p(60 * Math.hypot(br, bi) / half)] as const
  }
  for (let f = 0; f < frames; f += 2) {
    const o = f * HOP
    const second = f + 1 < frames
    for (let i = 0; i < N; i++) {
      re[i] = x[o + i] * win[i]
      im[i] = second ? x[o + HOP + i] * win[i] : 0
    }
    fft.run(re, im)
    for (let b = 0; b < 3; b++) {
      let s1 = 0, s2 = 0
      for (let k = edges[b]; k < edges[b + 1]; k++) {
        const [m1, m2] = mag(k)
        const d1 = m1 - pa[k]
        const d2 = m2 - m1
        if (d1 > 0) s1 += d1
        if (d2 > 0) s2 += d2
        pb[k] = m2
      }
      const w = edges[b + 1] - edges[b]
      if (f > 0) bands[b][f] = s1 / w
      if (second) bands[b][f + 1] = s2 / w
    }
    ;[pa, pb] = [pb, pa]
  }
  return { bands, rate: sr / HOP, frames }
}

/** Subtract a moving average and keep the peaks, then scale to unit deviation. */
function sharpen(e: Float32Array, rate: number) {
  const r = Math.round(rate * 0.2)
  const out = new Float32Array(e.length)
  let sum = 0
  for (let i = 0; i < Math.min(r, e.length); i++) sum += e[i]
  let ss = 0
  for (let i = 0; i < e.length; i++) {
    if (i + r < e.length) sum += e[i + r]
    if (i - r - 1 >= 0) sum -= e[i - r - 1]
    const n = Math.min(e.length - 1, i + r) - Math.max(0, i - r) + 1
    out[i] = Math.max(0, e[i] - sum / n)
    ss += out[i] ** 2
  }
  const k = 1 / (Math.sqrt(ss / Math.max(1, e.length)) || 1)
  for (let i = 0; i < out.length; i++) out[i] *= k
  return out
}

function autocorrelate(e: Float32Array, maxLag: number) {
  let n = 1
  while (n < e.length + maxLag + 1) n <<= 1
  const fft = new FFT(n)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  re.set(e)
  fft.run(re, im)
  for (let i = 0; i < n; i++) {
    re[i] = re[i] ** 2 + im[i] ** 2
    im[i] = 0
  }
  fft.run(re, im)
  const out = new Float32Array(maxLag + 1)
  for (let l = 0; l <= maxLag; l++) out[l] = re[l] / n / Math.max(1, e.length - l)
  return out
}

const sample = (a: Float32Array, x: number) => {
  const i = Math.floor(x)
  return i + 1 < a.length ? a[i] + (a[i + 1] - a[i]) * (x - i) : 0
}

/**
 * Does `bpm` divide the way 4/4 music does? Rewards energy at the beat, eighths and sixteenths and penalises
 * triplet positions. A tempo misread by 4/3 or 2/3 (easy to do on breakbeats) fails this clearly.
 * Works in short windows, so it tolerates small tempo errors and live drift.
 */
function metre(e: Float32Array, rate: number, bpm: number) {
  const win = Math.min(e.length, Math.round(rate * 10))
  const mag = (mult: number) => {
    const w = (2 * Math.PI * mult * bpm) / 60 / rate
    const cr = Math.cos(w), ci = Math.sin(w)
    let total = 0, count = 0
    for (let o = 0; o + win <= e.length; o += win) {
      let r = 1, q = 0, a = 0, b = 0, sum = 0
      for (let i = o; i < o + win; i++) {
        a += e[i] * r
        b += e[i] * q
        sum += e[i]
        const t = r * cr - q * ci
        q = r * ci + q * cr
        r = t
      }
      if (sum > win * 0.02) {
        total += Math.hypot(a, b) / sum
        count++
      }
    }
    return count ? total / count : 0
  }
  return mag(1) + 0.8 * mag(2) + 0.8 * mag(4) - 0.9 * mag(3) - 0.6 * mag(1.5) - 0.3 * mag(8 / 3)
}

/** Strength of a steady pulse at `bpm` across the whole track: Fourier magnitude at the beat and its harmonics. */
function pulse(e: Float32Array, rate: number, bpm: number) {
  let total = 0
  for (let h = 1; h <= 4; h++) {
    const w = (2 * Math.PI * h * bpm) / 60 / rate
    const cr = Math.cos(w), ci = Math.sin(w)
    let r = 1, q = 0, a = 0, b = 0
    for (let i = 0; i < e.length; i++) {
      a += e[i] * r
      b += e[i] * q
      const t = r * cr - q * ci
      q = r * ci + q * cr
      r = t
    }
    total += Math.hypot(a, b) / h
  }
  return total
}

/**
 * Tempo and beatgrid for a mono signal.
 * 1. Onset strength per band. 2. Autocorrelation scored at the beat, 2, 4 and 8 beats, with a mild preference
 * for the usual dance range, which settles half-time against double-time. 3. Refine to about 0.01 BPM using
 * phase coherence over the full track. 4. Find the beat offset, then the bar line.
 */
export function detectBpm(x: Float32Array, sr: number, range: BpmRange = { min: 70, max: 180 }): BpmResult | null {
  const { bands, rate, frames } = onsetEnvelopes(x, sr)
  if (frames < rate * 4) return null
  const [lo, mi, hi] = bands.map((b) => sharpen(b, rate))
  const env = new Float32Array(frames)
  let energy = 0
  for (let i = 0; i < frames; i++) energy += env[i] = lo[i] * 1.3 + mi[i] + hi[i] * 0.7
  if (energy < 1e-3) return null

  // Coarse tempo.
  const maxLag = Math.ceil((60 / 55) * rate * 8) + 2
  const ac = autocorrelate(env, Math.min(maxLag, frames - 1))
  const peakAt = (lag: number) => Math.max(sample(ac, lag - 0.5), sample(ac, lag), sample(ac, lag + 0.5))
  const prior = (b: number) => Math.exp(-0.5 * (Math.log2(b / 124) / 0.75) ** 2)
  const scored: { bpm: number; s: number }[] = []
  for (let bpm = 56; bpm <= 215; bpm += 0.25) {
    const lag = (60 / bpm) * rate
    const raw = peakAt(lag) + 0.7 * peakAt(lag * 2) + 0.9 * peakAt(lag * 4) + 0.4 * peakAt(lag * 8) - 0.6 * peakAt(lag * 1.5) - 0.3 * peakAt(lag * 0.75)
    scored.push({ bpm, s: raw * prior(bpm) })
  }
  scored.sort((a, b) => b.s - a.s)
  // Re-judge the best few, plus their half, double, 2/3 and 4/3 relatives, by how well they divide the bar.
  const top = scored[0].s || 1
  const strength = (b: number) => Math.max(0, scored.reduce((p, c) => (Math.abs(c.bpm - b) < Math.abs(p.bpm - b) ? c : p)).s / top)
  const cands: number[] = []
  const consider = (b: number) => {
    if (b >= 56 && b <= 215 && !cands.some((c) => Math.abs(c / b - 1) < 0.015)) cands.push(b)
  }
  for (const c of scored) if (cands.length < 6) consider(c.bpm)
  for (const r of [0.5, 2 / 3, 0.75, 4 / 3, 1.5, 2]) consider(scored[0].bpm * r)
  const judged = cands.map((b) => ({ bpm: b, s: 0.35 * strength(b) + metre(env, rate, b) * prior(b) }))
  judged.sort((a, b) => b.s - a.s)
  let bpm = judged[0].bpm

  // Bring it into the preferred range by octaves if possible.
  while (bpm < range.min && bpm * 2 <= range.max * 1.02) bpm *= 2
  while (bpm > range.max && bpm / 2 >= range.min * 0.98) bpm /= 2

  // Fine tempo. Step finely enough that the coherence lobe (about 1/duration wide) can't be missed.
  const dur = frames / rate
  let best = bpm
  let bestP = -1
  const search = (from: number, to: number, step: number) => {
    for (let b = from; b <= to; b += step) {
      const p = pulse(env, rate, b)
      if (p > bestP) (bestP = p), (best = b)
    }
  }
  const lobe = 60 / dur
  search(bpm - 1.2, bpm + 1.2, Math.max(0.02, lobe / 8))
  search(best - lobe / 6, best + lobe / 6, Math.max(0.002, lobe / 120))
  const round = Math.round(best)
  if (Math.abs(best - round) < Math.max(0.04, lobe / 10) && pulse(env, rate, round) > bestP * 0.985) best = round
  else best = Math.round(best * 100) / 100

  const offset = beatOffset(x, sr, best)
  let anchor = barOffset({ lo, mi, hi, x, sr, rate }, best, offset)
  // A beat a hair before zero folds round to the end of the bar; keep bar one at the start of the track.
  if ((240 / best) - anchor < 0.03) anchor -= 240 / best
  return { bpm: best, anchor, confidence: gridFit(env, rate, best, offset) }
}

/**
 * How much stronger the onsets are on the sixteenth-note grid than halfway between, over the whole track.
 * Drifting live drums or a wrong tempo smear this towards zero.
 */
function gridFit(env: Float32Array, rate: number, bpm: number, offset: number) {
  const step = (15 / bpm) * rate
  let on = 0, off = 0
  for (let t = offset * rate; t + step < env.length; t += step) {
    const near = (c: number) => {
      const i = Math.round(c)
      return Math.max(env[i - 2] ?? 0, env[i - 1] ?? 0, env[i] ?? 0, env[i + 1] ?? 0)
    }
    on += near(t)
    off += near(t + step / 2)
  }
  return on > 0 ? Math.max(0, Math.min(1, (on - off) / (on + off))) : 0
}

/** Fold a high-resolution attack curve over one beat and find where the hits land. */
function beatOffset(x: Float32Array, sr: number, bpm: number) {
  const hop = Math.max(1, Math.round(sr / 1000)) // 1 ms
  const n = Math.floor(x.length / hop)
  const period = (60 / bpm) * (sr / hop)
  const bins = Math.max(16, Math.round(period))
  const acc = new Float64Array(bins)
  // Low-passed energy, so kicks dominate, plus some full-band attack.
  let y1 = 0, y2 = 0, slowL = 0, slowF = 0
  const k = 1 - Math.exp((-2 * Math.PI * 180) / sr)
  let prevL = 0, prevF = 0
  for (let i = 0; i < n; i++) {
    let el = 0, ef = 0
    for (let j = i * hop; j < (i + 1) * hop; j++) {
      y1 += (x[j] - y1) * k
      y2 += (y1 - y2) * k
      el += y2 * y2
      ef += x[j] * x[j]
    }
    const l = Math.log1p(4000 * (el / hop))
    const f = Math.log1p(1000 * (ef / hop))
    slowL += (l - slowL) * 0.02
    slowF += (f - slowF) * 0.02
    const d = Math.max(0, l - prevL) * (l > slowL ? 1 : 0.2) + 0.6 * Math.max(0, f - prevF) * (f > slowF ? 1 : 0.2)
    prevL = l
    prevF = f
    acc[Math.floor(((i / period) % 1) * bins)] += d
  }
  // Attack shows up over a few ms; find the densest 12 ms and take its leading edge.
  const wid = Math.max(3, Math.round(12 / (hop / (sr / 1000))))
  let best = 0, bestS = -1
  for (let i = 0; i < bins; i++) {
    let s = 0
    for (let j = 0; j < wid; j++) s += acc[(i + j) % bins]
    if (s > bestS) (bestS = s), (best = i)
  }
  let peak = 0
  for (let j = 0; j < wid; j++) peak = Math.max(peak, acc[(best + j) % bins])
  let lead = 0
  while (lead < wid && acc[(best + lead) % bins] < peak * 0.35) lead++
  return (((best + lead) % bins) / bins) * (60 / bpm)
}

interface BarInput {
  lo: Float32Array
  mi: Float32Array
  hi: Float32Array
  x: Float32Array
  sr: number
  rate: number
}

/** Choose which of the four beats is beat one. */
function barOffset(e: BarInput, bpm: number, offset: number) {
  const beat = 60 / bpm
  const dur = e.x.length / e.sr
  const beats = Math.floor((dur - offset) / beat)
  if (beats < 16) return offset
  const at = (env: Float32Array, t: number) => {
    // Flux frames lead the onset by up to a window, so look slightly to both sides.
    const c = Math.round(t * e.rate)
    let m = 0
    for (let i = c - 4; i <= c + 2; i++) if (i >= 0 && i < env.length && env[i] > m) m = env[i]
    return m
  }
  // Loudness and tone per beat, for spotting section and chord changes.
  const levels = new Float32Array(beats)
  const bass = Array.from({ length: beats }, () => new Float32Array(12))
  const dec = Math.max(1, Math.round(e.sr / 2756))
  const dsr = e.sr / dec
  const len = Math.min(1024, Math.floor(beat * dsr))
  const freqs = Array.from({ length: 36 }, (_, i) => 65.41 * 2 ** (i / 12))
  for (let b = 0; b < beats; b++) {
    const s = Math.floor((offset + b * beat) * e.sr)
    let rms = 0
    const seg = new Float32Array(len)
    for (let i = 0; i < len; i++) {
      let v = 0
      for (let j = 0; j < dec; j++) v += e.x[s + i * dec + j] ?? 0
      seg[i] = v / dec
      rms += seg[i] ** 2
    }
    levels[b] = Math.log1p(200 * Math.sqrt(rms / len))
    for (let f = 0; f < 36; f++) {
      const c = 2 * Math.cos((2 * Math.PI * freqs[f]) / dsr)
      let s1 = 0, s2 = 0
      for (let i = 0; i < len; i++) {
        const s0 = seg[i] + c * s1 - s2
        s2 = s1
        s1 = s0
      }
      bass[b][f % 12] += Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2))
    }
    let nrm = 0
    for (const v of bass[b]) nrm += v * v
    nrm = Math.sqrt(nrm) || 1
    for (let i = 0; i < 12; i++) bass[b][i] /= nrm
  }
  const cols = [0, 1, 2, 3].map(() => ({ kick: 0, clap: 0, change: 0, jump: 0 }))
  for (let b = 0; b < beats; b++) {
    const c = cols[b % 4]
    const t = offset + b * beat
    c.kick += at(e.lo, t)
    c.clap += at(e.mi, t) + at(e.hi, t)
    if (b > 1 && b + 1 < beats) {
      // Two beats either side, so one instrument entering mid-bar doesn't look like a chord change.
      let dot = 0, na = 0, nb = 0
      for (let i = 0; i < 12; i++) {
        const p = bass[b - 1][i] + bass[b - 2][i]
        const q = bass[b][i] + bass[b + 1][i]
        dot += p * q
        na += p * p
        nb += q * q
      }
      c.change += 1 - dot / (Math.sqrt(na * nb) || 1)
      if (b > 3 && b + 3 < beats) {
        const before = (levels[b - 1] + levels[b - 2] + levels[b - 3] + levels[b - 4]) / 4
        const after = (levels[b] + levels[b + 1] + levels[b + 2] + levels[b + 3]) / 4
        c.jump += Math.max(0, Math.abs(after - before) - 0.15)
      }
    }
  }
  const norm = (k: keyof (typeof cols)[0]) => {
    const v = cols.map((c) => c[k])
    const m = v.reduce((a, b) => a + b) / 4
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / 4)
    // Ignore a feature whose spread is just noise.
    return v.map((q) => (sd > m * 0.02 ? (q - m) / (sd || 1) : 0))
  }
  const kick = norm('kick'), clap = norm('clap'), change = norm('change'), jump = norm('jump')
  // Claps on 2 and 4 rule those beats out; harmony and section changes pick between 1 and 3.
  const score = [0, 1, 2, 3].map((i) => 0.6 * kick[i] - 0.5 * clap[i] + 1.2 * change[i] + 1.0 * jump[i])
  // Music usually starts on a bar line: a small vote for the first beat that is properly loud.
  const typical = [...levels].sort((a, b) => a - b)[beats >> 1]
  const start = levels.findIndex((l) => l > typical * 0.4)
  if (start >= 0) score[start % 4] += 0.7
  const first = score.indexOf(Math.max(...score))
  return offset + first * beat
}
