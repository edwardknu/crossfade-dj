import type { Analysis, AnalyzeRequest } from './analyze.worker'
import { mixToMono } from '../engine/pcm'
import type { BpmRange } from './bpm'

let worker: Worker | null = null
let seq = 0
const waiting = new Map<number, { ok: (a: Analysis) => void; no: (e: Error) => void }>()

function getWorker() {
  if (worker) return worker
  worker = new Worker(new URL('./analyze.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ id: number; result?: Analysis; error?: string }>) => {
    const w = waiting.get(e.data.id)
    waiting.delete(e.data.id)
    if (e.data.result) w?.ok(e.data.result)
    else w?.no(new Error(e.data.error ?? 'Analysis failed'))
  }
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.no(new Error(e.message || 'Analysis failed'))
    waiting.clear()
    worker = null
  }
  return worker
}

/** Tempo, key and waveform, computed off the main thread. */
export async function analyze(buffer: AudioBuffer, range: BpmRange): Promise<Analysis> {
  const mono = await mixToMono(buffer)
  return new Promise((ok, no) => {
    const id = ++seq
    waiting.set(id, { ok, no })
    const req: AnalyzeRequest = { id, mono, sr: buffer.sampleRate, range }
    getWorker().postMessage(req, [mono.buffer])
  })
}
