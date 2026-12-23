import { detectBpm, type BpmRange, type BpmResult } from './bpm'
import { detectKey, type KeyIndex } from './key'
import { buildWaveform, type Waveform } from './waveform'
import { loudness } from './loudness'

export interface AnalyzeRequest {
  id: number
  mono: Float32Array
  sr: number
  range: BpmRange
}
export interface Analysis {
  grid: BpmResult | null
  key: KeyIndex | null
  wave: Waveform
  loudness: number | null
}

self.onmessage = (e: MessageEvent<AnalyzeRequest>) => {
  const { id, mono, sr, range } = e.data
  try {
    const wave = buildWaveform(mono, sr)
    const result: Analysis = { wave, grid: detectBpm(mono, sr, range), key: detectKey(mono, sr), loudness: loudness(mono, sr) }
    self.postMessage({ id, result }, { transfer: [wave.detail.buffer, wave.overview.buffer] })
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message })
  }
}
