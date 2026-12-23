import { wavHeader } from './wav'

export interface RecFormat {
  id: string
  label: string
  ext: string
  mime: string
}

const CANDIDATES: RecFormat[] = [
  { id: 'm4a', label: 'M4A (AAC), small, plays anywhere', ext: 'm4a', mime: 'audio/mp4;codecs=mp4a.40.2' },
  { id: 'mp4', label: 'M4A, small', ext: 'm4a', mime: 'audio/mp4' },
  { id: 'webm', label: 'WebM (Opus), small', ext: 'webm', mime: 'audio/webm;codecs=opus' },
  { id: 'ogg', label: 'Ogg (Opus), small', ext: 'ogg', mime: 'audio/ogg;codecs=opus' },
]

export function recordingFormats(): RecFormat[] {
  const wav: RecFormat = { id: 'wav', label: 'WAV, full quality, about 10 MB a minute', ext: 'wav', mime: 'audio/wav' }
  if (typeof MediaRecorder === 'undefined') return [wav]
  const ok = CANDIDATES.filter((f) => MediaRecorder.isTypeSupported(f.mime))
  return [wav, ...ok.filter((f) => f.id !== 'mp4' || !ok.some((o) => o.id === 'm4a'))]
}

const MB = 1024 * 1024

/** Records the limited master. Capture happens on the audio thread, so UI work can't cause gaps. */
export class Recorder {
  state: 'idle' | 'recording' | 'paused' = 'idle'
  private format: RecFormat | null = null
  private elapsed = 0
  private since = 0
  private parts: Blob[] = []
  private pending: Int16Array<ArrayBuffer>[] = []
  private pendingBytes = 0
  private bytes = 0
  private capture: AudioWorkletNode | null = null
  private media: MediaRecorder | null = null
  private stream: MediaStreamAudioDestinationNode | null = null
  private onDone: (() => void) | null = null

  constructor(private ctx: AudioContext, private source: AudioNode) {}

  get seconds() {
    if (this.format?.id === 'wav') return this.bytes / 4 / this.ctx.sampleRate
    return this.elapsed + (this.state === 'recording' ? this.ctx.currentTime - this.since : 0)
  }

  start(format: RecFormat) {
    if (this.state !== 'idle') return
    this.format = format
    this.elapsed = this.bytes = this.pendingBytes = 0
    this.parts = []
    this.pending = []
    this.since = this.ctx.currentTime
    if (format.id === 'wav') {
      const cap = new AudioWorkletNode(this.ctx, 'dj-capture', { numberOfInputs: 1, numberOfOutputs: 1 })
      cap.port.onmessage = (e: MessageEvent<Int16Array<ArrayBuffer> | 'done'>) => {
        if (e.data === 'done') return this.onDone?.()
        this.pending.push(e.data)
        this.pendingBytes += e.data.byteLength
        this.bytes += e.data.byteLength
        // Roll raw samples into Blobs, which browsers can keep on disk instead of in memory.
        if (this.pendingBytes > 4 * MB) this.roll()
      }
      this.source.connect(cap)
      cap.connect(this.ctx.destination) // silent; keeps the node running
      cap.port.postMessage('start')
      this.capture = cap
    } else {
      this.stream ??= this.ctx.createMediaStreamDestination()
      this.source.connect(this.stream)
      const m = new MediaRecorder(this.stream.stream, { mimeType: format.mime, audioBitsPerSecond: 256_000 })
      m.ondataavailable = (e) => e.data.size && this.parts.push(e.data)
      m.onstop = () => this.onDone?.()
      m.start(2000)
      this.media = m
    }
    this.state = 'recording'
  }

  private roll() {
    if (!this.pending.length) return
    this.parts.push(new Blob(this.pending))
    this.pending = []
    this.pendingBytes = 0
  }

  pause() {
    if (this.state !== 'recording') return
    this.elapsed += this.ctx.currentTime - this.since
    this.capture?.port.postMessage('pause')
    this.media?.pause()
    this.state = 'paused'
  }

  resume() {
    if (this.state !== 'paused') return
    this.since = this.ctx.currentTime
    this.capture?.port.postMessage('start')
    this.media?.resume()
    this.state = 'recording'
  }

  async stop(): Promise<{ blob: Blob; seconds: number; format: RecFormat } | null> {
    if (this.state === 'idle' || !this.format) return null
    const format = this.format
    if (this.state === 'recording') this.elapsed += this.ctx.currentTime - this.since
    this.state = 'paused'
    await new Promise<void>((done) => {
      this.onDone = done
      if (this.capture) this.capture.port.postMessage('stop')
      else this.media!.stop()
    })
    this.onDone = null
    const seconds = this.seconds
    let blob: Blob
    if (this.capture) {
      this.roll()
      blob = new Blob([wavHeader(this.bytes, this.ctx.sampleRate), ...this.parts], { type: 'audio/wav' })
      this.source.disconnect(this.capture)
      this.capture.disconnect()
      this.capture = null
    } else {
      blob = new Blob(this.parts, { type: format.mime.split(';')[0] })
      this.source.disconnect(this.stream!)
      this.media = null
    }
    this.parts = []
    this.state = 'idle'
    return { blob, seconds, format }
  }
}
