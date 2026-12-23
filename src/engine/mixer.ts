/** Pure control curves, separate from the audio graph so they can be tested directly. */

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Crossfader gains for position x (-1 = A, 1 = B). `curve` 0 is a smooth equal-power blend; 1 is a sharp
 * cut where both decks stay at full level until the last few percent of travel, for scratching.
 */
export function crossfade(x: number, curve: number): [number, number] {
  const region = 1 - 0.95 * clamp(curve, 0, 1)
  const side = (t: number) => {
    const u = (t - (1 - region)) / region
    return u <= 0 ? 1 : u >= 1 ? 0 : Math.cos((u * Math.PI) / 2)
  }
  const t = (clamp(x, -1, 1) + 1) / 2
  return [side(t), side(1 - t)]
}

/** EQ knob (-1..1) to gain: full kill at the bottom, unity in the middle, +6 dB at the top. */
export const eqGain = (k: number) => (k <= 0 ? (1 + clamp(k, -1, 0)) ** 2 : Math.pow(10, (6 * clamp(k, 0, 1)) / 20))
export const eqLabel = (k: number) => {
  const g = eqGain(k)
  return g < 0.001 ? 'Kill' : fmtDb(20 * Math.log10(g))
}

/** Trim knob (-1..1) covers -24..+12 dB with unity in the middle. */
export const trimDb = (k: number) => (k < 0 ? 24 * k : 12 * k)
export const dbToGain = (db: number) => Math.pow(10, db / 20)
export const fmtDb = (db: number) => (Math.abs(db) < 0.05 ? '0 dB' : (db > 0 ? '+' : '') + db.toFixed(1) + ' dB')

/** Channel fader taper: roughly what a DJ mixer's fader feels like. */
export const faderGain = (v: number) => clamp(v, 0, 1) ** 2

/** Bipolar filter knob: left sweeps a low-pass down, right sweeps a high-pass up, centre is off. */
export function filterFreqs(k: number, nyquist: number): { lp: number; hp: number } {
  const dead = 0.02
  if (Math.abs(k) < dead) return { lp: nyquist, hp: 0 }
  const t = (Math.abs(k) - dead) / (1 - dead)
  return k < 0 ? { lp: Math.min(nyquist, 20000 * Math.pow(60 / 20000, t)), hp: 0 } : { lp: nyquist, hp: 20 * Math.pow(9000 / 20, t) }
}

/** Headphone blend: 0 = cue only, 1 = master only, equal power in between. */
export const cueMixGains = (m: number): [number, number] => [Math.cos((m * Math.PI) / 2), Math.sin((m * Math.PI) / 2)]
