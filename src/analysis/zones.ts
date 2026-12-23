import { timeOfBeat, type Grid } from '../engine/dsp/grid'
import type { Waveform } from './waveform'

export interface Zones {
  /** quiet opening: a good place to bring this song in */
  in: [number, number]
  /** quiet ending: a good place to leave it */
  out: [number, number]
}
const cache = new WeakMap<Waveform, { grid: Grid | null; z: Zones | null }>()

/**
 * Where a DJ would usually mix: before the song reaches full energy, and after it leaves it.
 * It goes by loudness alone, so treat it as a suggestion.
 */
export function mixZones(w: Waveform, grid: Grid | null): Zones | null {
  const c = cache.get(w)
  if (c && c.grid === grid) return c.z
  const z = find(w, grid)
  cache.set(w, { grid, z })
  return z
}
function find(w: Waveform, grid: Grid | null): Zones | null {
  const n = w.overview.length / 3
  const dur = w.duration
  if (dur < 40 || !n) return null
  const e = new Float32Array(n)
  for (let i = 0; i < n; i++) e[i] = w.overview[i * 3] + 0.6 * w.overview[i * 3 + 1] + 0.3 * w.overview[i * 3 + 2]
  // Average over about four seconds, so one loud hit doesn't count as the song starting.
  const r = Math.max(1, Math.round((2 / dur) * n))
  const sum = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + e[i]
  const s = e.map((_, i) => {
    const a = Math.max(0, i - r), b = Math.min(n, i + r + 1)
    return (sum[b] - sum[a]) / (b - a)
  })
  const full = [...s].sort((a, b) => a - b)[Math.floor(n * 0.8)] * 0.72
  if (full <= 0) return null
  const first = Math.max(0, e.findIndex((v) => v > full * 0.08))
  const last = n - 1 - Math.max(0, [...e].reverse().findIndex((v) => v > full * 0.08))
  const up = s.findIndex((v) => v >= full)
  const down = n - 1 - [...s].reverse().findIndex((v) => v >= full)
  const t = (i: number) => (i / n) * dur
  const bar = (x: number) => {
    if (!grid) return x
    const b = Math.round(((x - grid.anchor) * grid.bpm) / 60 / 16) * 16
    return timeOfBeat(grid, b)
  }
  // Songs that start or end at full energy still need a stretch to mix over: eight bars, or 16 seconds.
  const least = grid ? (32 * 60) / grid.bpm : 16
  const a = t(first), d = t(last)
  const inEnd = Math.min(dur * 0.4, Math.max(a + least, bar(t(up))))
  const outStart = Math.max(dur * 0.6, Math.min(d - least, bar(t(down))))
  return { in: [a, inEnd], out: [outStart, d] }
}
