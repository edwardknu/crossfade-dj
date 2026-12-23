import { Deck, Pcm } from './dsp/deck'

export interface HowHeard {
  tempo: number
  keylock: boolean
  semitones: number
  gain: number
}

/** Plays part of a track through a private deck, so a sample of it sounds the way it did in the mix. */
export function renderPart(channels: Int16Array[], gain: number, sr: number, h: HowHeard): [Float32Array, Float32Array] {
  const deck = new Deck(sr)
  deck.load(new Pcm(channels, gain * h.gain), null)
  deck.tempo = h.tempo
  deck.keylock = h.keylock
  deck.setTone(h.semitones)
  deck.play()
  const n = Math.max(1, Math.round(channels[0].length / h.tempo))
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  deck.process(L, R, n)
  let peak = 1
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
  const fade = Math.min(n, Math.round(0.003 * sr))
  for (let i = 0; i < n; i++) {
    const k = Math.min(1, (n - 1 - i) / fade) / peak
    L[i] *= k
    R[i] *= k
  }
  return [L, R]
}
