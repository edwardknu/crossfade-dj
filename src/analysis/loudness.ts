/** Loudness of the busy parts of a track in dBFS: the 80th-percentile RMS over 400 ms windows. */
export function loudness(x: Float32Array, sr: number): number | null {
  const w = Math.round(sr * 0.4)
  const v: number[] = []
  for (let o = 0; o + w <= x.length; o += w) {
    let s = 0
    for (let i = o; i < o + w; i += 2) s += x[i] * x[i]
    v.push(s / (w / 2))
  }
  if (!v.length) return null
  v.sort((a, b) => a - b)
  const r = v[Math.floor(v.length * 0.8)]
  return r > 1e-7 ? 10 * Math.log10(r) : null
}

export const TARGET_DB = -14
/** Trim knob position (-1..1) that brings a track to the common level, limited to a sensible range. */
export function autoTrim(db: number | null) {
  if (db === null) return 0
  const g = Math.max(-9, Math.min(8, TARGET_DB - db))
  return g < 0 ? g / 24 : g / 12
}
