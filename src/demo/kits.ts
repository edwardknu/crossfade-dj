/**
 * Built-in sampler kits. Every sound is synthesised here from scratch, so there is nothing to download
 * and nothing to license. Sounds marked `timed` are made for a tempo; all are unpitched or neutral
 * enough to sit over any key.
 */
import { drums, make, rng, saw } from './synth'

export interface KitSound {
  name: string
  loop?: boolean
  /** length depends on the tempo it is made for */
  timed?: boolean
  render: (sr: number, bpm: number) => Float32Array
}
export interface Kit {
  id: string
  name: string
  about: string
  sounds: KitSound[]
}

const TAU = 2 * Math.PI
const fade = (t: number, sec: number, out = 0.01) => Math.min(1, t / 0.002) * Math.min(1, Math.max(0, (sec - t) / out))

/** Noise through a resonant filter whose centre and level follow the given curves. */
function sweep(sr: number, sec: number, hz: (k: number) => number, level: (k: number) => number, seed: number, low = false) {
  const r = rng(seed)
  let l = 0, b = 0
  return make(sr, sec, (t) => {
    const k = t / sec
    const g = 2 * Math.sin((Math.PI * Math.min(sr / 7, hz(k))) / sr)
    l += g * b
    b += g * (r() * 2 - 1 - l - 0.5 * b)
    return (low ? l : b) * level(k) * fade(t, sec, 0.008)
  })
}
/** A tone whose pitch follows a curve in seconds. */
function tone(sr: number, sec: number, hz: (t: number) => number, level: (t: number) => number, shape: (ph: number) => number = (p) => Math.sin(TAU * p)) {
  let ph = 0
  return make(sr, sec, (t) => {
    ph += hz(t) / sr
    return shape(ph) * level(t) * fade(t, sec)
  })
}
const square = (p: number) => Math.tanh(Math.sin(TAU * p) * 6)

// ---- drum machine ------------------------------------------------------------------------------

const deepKick = (sr: number) => tone(sr, 0.9, (t) => 46 + 130 * Math.exp(-t * 45), (t) => Math.exp(-t * 4.2))
const rim = (sr: number) => make(sr, 0.06, (t) => (Math.sin(TAU * 1700 * t) + 0.7 * Math.sin(TAU * 820 * t)) * Math.exp(-t * 95) * fade(t, 0.06))
const tom = (sr: number, hz = 110) => tone(sr, 0.45, (t) => hz * (1 + 0.7 * Math.exp(-t * 28)), (t) => Math.exp(-t * 8))
const cowbell = (sr: number) => {
  const a = { v: 0 }, b = { v: 0 }
  return make(sr, 0.4, (t) => {
    a.v += 540 / sr
    b.v += 800 / sr
    return (square(a.v) + square(b.v)) * 0.5 * (0.6 * Math.exp(-t * 40) + 0.4 * Math.exp(-t * 9)) * fade(t, 0.4)
  })
}
const shaker = (sr: number, sec = 0.09) => sweep(sr, sec, () => 6500, (k) => Math.sin(Math.PI * Math.sqrt(k)) * 0.9, 31)
const crash = (sr: number) => {
  const r = rng(41)
  const parts = [3170, 4210, 5370, 6730, 8090]
  let a = 0
  return make(sr, 2.4, (t) => {
    const w = r() * 2 - 1
    const h = w - a
    a = w
    return (h * 0.45 + parts.reduce((s, f) => s + Math.sin(TAU * f * t), 0) * 0.05) * Math.exp(-t * 2.2) * fade(t, 2.4, 0.2)
  })
}

// ---- transitions -------------------------------------------------------------------------------

const riser = (beats: number) => (sr: number, bpm: number) => sweep(sr, (beats * 60) / bpm, (k) => 250 * 28 ** k, (k) => k * k, 21)
const fall = (beats: number) => (sr: number, bpm: number) => sweep(sr, (beats * 60) / bpm, (k) => 7000 * 0.03 ** k, (k) => (1 - k) ** 1.4, 23)
const reversed = (x: Float32Array) => x.slice().reverse()
/** The last `beats` of a reversed crash, so it lands exactly on the beat after it ends. */
const reverseCrash = (beats: number) => (sr: number, bpm: number) => {
  const n = Math.round(((beats * 60) / bpm) * sr)
  const c = reversed(crash(sr))
  const o = new Float32Array(n)
  o.set(c.subarray(Math.max(0, c.length - n)), Math.max(0, n - c.length))
  for (let i = 0; i < 400 && i < n; i++) o[i] *= i / 400
  return o
}
const impact = (sr: number) => {
  const c = crash(sr)
  const boom = tone(sr, 2.4, (t) => 34 + 70 * Math.exp(-t * 7), (t) => Math.exp(-t * 1.9), (p) => Math.tanh(Math.sin(TAU * p) * 1.7))
  return c.map((v, i) => v * 0.5 + boom[i] * 0.9)
}
const subDrop = (sr: number) => tone(sr, 2.6, (t) => 28 + 90 * Math.exp(-t * 1.5), (t) => Math.exp(-t * 0.9), (p) => Math.tanh(Math.sin(TAU * p) * 1.4))
/** Snare hits that double in speed every bar and get louder: the classic run into a drop. */
const snareBuild = (sr: number, bpm: number) => {
  const hits: Hit[] = []
  const s = drums.snare(sr)
  ;[1, 0.5, 0.25, 0.125].forEach((step, bar) => {
    for (let b = 0; b < 4; b += step) hits.push([bar * 4 + b, s, 0.3 + 0.7 * ((bar * 4 + b) / 16)])
  })
  return sequence(sr, bpm, 16, hits, false)
}

// ---- party -------------------------------------------------------------------------------------

const hornAt = (sr: number, sec: number) => {
  const ph = [0, 0, 0]
  return make(sr, sec, (t) => {
    let v = 0
    ;[311, 392, 466].forEach((f, i) => {
      ph[i] += (f * (1 - 0.06 * Math.exp(-t * 30))) / sr
      v += Math.tanh(saw(ph[i]) * 2)
    })
    return (v / 3) * Math.min(1, t * 200) * Math.min(1, (sec - t) * 14)
  })
}
const hornRun = (sr: number) => {
  const short = hornAt(sr, 0.13), long = hornAt(sr, 0.85)
  const o = new Float32Array(Math.round(sr * 1.4))
  ;[0, 0.17, 0.34].forEach((t) => o.set(short, Math.round(t * sr)))
  o.set(long, Math.round(0.53 * sr))
  return o
}
const siren = (sr: number) => tone(sr, 2, (t) => 650 + 350 * Math.sin(TAU * t), () => 0.6, (p) => Math.tanh(Math.sin(TAU * p) * 2.5))
const laser = (sr: number) => tone(sr, 0.35, (t) => 180 + 3200 * Math.exp(-t * 13), (t) => Math.exp(-t * 5), square)
const zaps = (sr: number) => tone(sr, 0.72, (t) => 250 + 2400 * Math.exp(-(t % 0.12) * 26), (t) => 1 - t * 0.9, square)
/** A record being pulled back by hand: wow, noise and a stop. */
const rewind = (sr: number) => {
  const n = sweep(sr, 1.3, (k) => 900 + 3800 * Math.sin(Math.PI * Math.min(1, k * 1.15)) ** 2, (k) => 0.7 * (1 - k * 0.5), 51)
  const w = tone(sr, 1.3, (t) => 180 + 1500 * Math.sin(Math.PI * Math.min(1, t / 1.15)) ** 2 * (1 + 0.25 * Math.sin(TAU * 9 * t)), (t) => 0.5 * (1 - t / 1.4), saw)
  return n.map((v, i) => v + w[i])
}
const whistle = (sr: number) => tone(sr, 0.9, (t) => 2350 + 130 * square(t * 32), (t) => 0.7 * (t < 0.16 || t > 0.24 ? 1 : 0.05))

// ---- loops -------------------------------------------------------------------------------------

type Hit = [beat: number, sound: Float32Array, level: number]
/** Places hits on a beat grid. In a loop, anything ringing past the end wraps round so the join is seamless. */
function sequence(sr: number, bpm: number, beats: number, hits: Hit[], wrap = true) {
  const n = Math.round(((beats * 60) / bpm) * sr)
  const o = new Float32Array(n)
  for (const [beat, x, g] of hits) {
    const at = Math.round((beat / beats) * n)
    for (let i = 0; i < x.length; i++) {
      if (at + i < n) o[at + i] += x[i] * g
      else if (wrap) o[(at + i) % n] += x[i] * g
      else break
    }
  }
  if (!wrap) for (let i = 1; i <= 200 && i <= n; i++) o[n - i] *= i / 200
  return o
}
const every = (step: number, beats: number, x: Float32Array, g: (i: number) => number, from = 0): Hit[] =>
  Array.from({ length: Math.round((beats - from) / step) }, (_, i): Hit => [from + i * step, x, g(i)])
const at = (x: Float32Array, g: number, ...beats: number[]) => beats.map((b): Hit => [b, x, g])

const loop = (name: string, beats: number, f: (sr: number) => Hit[]): KitSound => ({ name, loop: true, timed: true, render: (sr, bpm) => sequence(sr, bpm, beats, f(sr)) })

export const KITS: Kit[] = [
  {
    id: 'starter', name: 'Starter', about: 'A bit of everything',
    sounds: [
      { name: 'Kick', render: (sr) => drums.kick(sr) },
      { name: 'Clap', render: (sr) => drums.clap(sr) },
      { name: 'Snare', render: (sr) => drums.snare(sr) },
      { name: 'Open hat', render: (sr) => drums.hat(sr, true) },
      { name: 'Air horn', render: (sr) => hornAt(sr, 0.75) },
      { name: 'Riser', timed: true, render: riser(8) },
      { name: 'Boom', render: subDrop },
      { name: 'Siren', loop: true, render: siren },
    ],
  },
  {
    id: 'drums', name: 'Drum machine', about: 'Play your own fills over the mix',
    sounds: [
      { name: 'Deep kick', render: deepKick },
      { name: 'Snare', render: (sr) => drums.snare(sr) },
      { name: 'Clap', render: (sr) => drums.clap(sr) },
      { name: 'Closed hat', render: (sr) => drums.hat(sr) },
      { name: 'Open hat', render: (sr) => drums.hat(sr, true) },
      { name: 'Cowbell', render: cowbell },
      { name: 'Tom', render: (sr) => tom(sr) },
      { name: 'Rim', render: rim },
    ],
  },
  {
    id: 'transitions', name: 'Transitions', about: 'Build up to a drop and cover a change of song',
    sounds: [
      { name: 'Rise 2 bar', timed: true, render: riser(8) },
      { name: 'Rise 4 bar', timed: true, render: riser(16) },
      { name: 'Snare build', timed: true, render: snareBuild },
      { name: 'Rev crash', timed: true, render: reverseCrash(4) },
      { name: 'Impact', render: impact },
      { name: 'Crash', render: crash },
      { name: 'Fall 2 bar', timed: true, render: fall(8) },
      { name: 'Sub drop', render: subDrop },
    ],
  },
  {
    id: 'party', name: 'Party', about: 'Horns, sirens and rewinds',
    sounds: [
      { name: 'Air horn', render: (sr) => hornAt(sr, 0.75) },
      { name: 'Horn run', render: hornRun },
      { name: 'Siren', loop: true, render: siren },
      { name: 'Rewind', render: rewind },
      { name: 'Laser', render: laser },
      { name: 'Zaps', render: zaps },
      { name: 'Whistle', render: whistle },
      { name: 'Impact', render: impact },
    ],
  },
  {
    id: 'loops', name: 'Beat loops', about: 'Drum loops made at the tempo playing now',
    sounds: [
      loop('House beat', 4, (sr) => [...at(drums.kick(sr), 0.9, 0, 1, 2, 3), ...at(drums.clap(sr), 0.6, 1, 3), ...at(drums.hat(sr, true), 0.5, 0.5, 1.5, 2.5, 3.5)]),
      loop('Breakbeat', 4, (sr) => [...at(drums.kick(sr), 0.9, 0, 0.75, 2.5), ...at(drums.snare(sr), 0.7, 1, 3), ...at(drums.snare(sr), 0.2, 1.75, 2.25), ...every(0.5, 4, drums.hat(sr), (i) => (i % 2 ? 0.35 : 0.6))]),
      loop('Half-time', 4, (sr) => [...at(deepKick(sr), 0.8, 0, 1.5), ...at(drums.snare(sr), 0.8, 2), ...every(0.25, 4, drums.hat(sr), (i) => (i % 4 === 0 ? 0.5 : 0.25))]),
      loop('Kick only', 4, (sr) => at(drums.kick(sr, 1.3), 0.95, 0, 1, 2, 3)),
      loop('Hats', 4, (sr) => [...every(0.25, 4, drums.hat(sr), (i) => (i % 4 === 0 ? 0.7 : 0.35)), ...at(drums.hat(sr, true), 0.6, 0.5, 1.5, 2.5, 3.5)]),
      loop('Shaker', 4, (sr) => every(0.25, 4, shaker(sr), (i) => [0.9, 0.35, 0.6, 0.4][i % 4])),
      loop('Toms', 4, (sr) => [...at(tom(sr, 90), 0.8, 0, 1.5, 3), ...at(tom(sr, 140), 0.6, 0.75, 2.25), ...at(rim(sr), 0.5, 1, 2.5, 3.5)]),
      loop('Cowbell', 4, (sr) => [...at(cowbell(sr), 0.6, 0, 0.75, 1.5, 2.5, 3.25), ...at(rim(sr), 0.4, 1, 3)]),
    ],
  },
]

/** One finished sound, brought to a common peak so no pad jumps out. */
export function renderSound(s: KitSound, sr: number, bpm: number): Float32Array {
  const x = s.render(sr, bpm)
  let p = 0
  for (const v of x) p = Math.max(p, Math.abs(v))
  const g = 0.8 / (p || 1)
  for (let i = 0; i < x.length; i++) x[i] *= g
  return x
}
