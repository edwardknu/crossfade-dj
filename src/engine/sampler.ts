export interface Voice {
  src: AudioBufferSourceNode
  gain: GainNode
}

/** Sixteen sample slots played straight into the mix. Each slot is monophonic: retriggering restarts it. */
/**
 * When to start a loop so it runs in step with a deck. `beat` is the deck's position in beats and `beatSec`
 * how long a beat lasts at its current tempo. A tap just after a beat starts at once, but as far into the
 * sound as the tap was late, so the loop is on the beat from then on.
 */
export function loopStart(beat: number, beatSec: number, now: number, lead = 0.01): { when: number; offset: number } {
  const at = beat + lead / beatSec // the soonest moment that can still be scheduled exactly
  const late = at - Math.floor(at)
  if (late < 0.08) return { when: now + lead, offset: late * beatSec }
  return { when: now + lead + (1 - late) * beatSec, offset: 0 }
}

export class Sampler {
  private buffers: (AudioBuffer | null)[] = Array(16).fill(null)
  private gains: GainNode[]
  private voices: (Voice | null)[] = Array(16).fill(null)
  onChange: (playing: boolean[]) => void = () => {}

  constructor(private ctx: AudioContext, out: AudioNode) {
    this.gains = this.buffers.map(() => {
      const g = ctx.createGain()
      g.connect(out)
      return g
    })
  }

  setBuffer(i: number, b: AudioBuffer | null) {
    this.stop(i)
    this.buffers[i] = b
  }
  setVolume(i: number, v: number) {
    this.gains[i].gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.01)
  }
  isPlaying(i: number) {
    return !!this.voices[i]
  }

  /** `when` is an AudioContext time, used to start loops on a beat; `offset` skips into the sound, in seconds. */
  play(i: number, loop: boolean, when = 0, offset = 0) {
    const buffer = this.buffers[i]
    if (!buffer) return
    this.stop(i)
    const src = new AudioBufferSourceNode(this.ctx, { buffer, loop })
    const gain = this.ctx.createGain()
    src.connect(gain).connect(this.gains[i])
    const voice = { src, gain }
    this.voices[i] = voice
    src.onended = () => {
      gain.disconnect()
      if (this.voices[i] === voice) {
        this.voices[i] = null
        this.emit()
      }
    }
    if (offset > 0) {
      // Starting part-way in would click, so ease in over a few milliseconds.
      const t = Math.max(when, this.ctx.currentTime)
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(1, t + 0.003)
    }
    src.start(when, offset % buffer.duration)
    this.emit()
  }

  stop(i: number) {
    const v = this.voices[i]
    if (!v) return
    this.voices[i] = null
    const t = this.ctx.currentTime
    v.gain.gain.setTargetAtTime(0, t, 0.006)
    v.src.stop(t + 0.04)
    this.emit()
  }
  stopAll() {
    this.voices.forEach((_, i) => this.stop(i))
  }
  private emit() {
    this.onChange(this.voices.map(Boolean))
  }
}
