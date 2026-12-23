import { beatAt, beatLength, phaseKeepingTarget, snapFloor, snapNearest, type Grid } from './grid'
import { Stretcher } from './stretch'

/** Decoded track audio. Stored as 16-bit to halve memory, which matters most on iPad. */
export class Pcm {
  readonly frames: number
  private l: Int16Array
  private r: Int16Array
  private g: number
  constructor(
    readonly channels: Int16Array[],
    readonly gain = 1,
  ) {
    this.l = channels[0]
    this.r = channels[1] ?? channels[0]
    this.frames = this.l.length
    this.g = gain / 32767
  }
  at(ch: number, i: number): number {
    if (i < 0 || i >= this.frames) return 0
    return (ch === 0 ? this.l[i] : this.r[i]) * this.g
  }
  /** Catmull-Rom interpolation at a fractional frame. */
  read(pos: number, out: Float32Array) {
    const i = Math.floor(pos)
    const f = pos - i
    if (f === 0) {
      out[0] = this.at(0, i)
      out[1] = this.at(1, i)
      return
    }
    if (i < 1 || i + 2 >= this.frames) {
      for (let c = 0; c < 2; c++) out[c] = this.at(c, i) * (1 - f) + this.at(c, i + 1) * f
      return
    }
    out[0] = cubic(this.l, i, f) * this.g
    out[1] = cubic(this.r, i, f) * this.g
  }
}

function cubic(d: Int16Array, i: number, f: number) {
  const a = d[i - 1], b = d[i], c = d[i + 1], e = d[i + 2]
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)))
}

export interface DeckStatus {
  loaded: boolean
  playing: boolean
  /** seconds into the track */
  pos: number
  /** seconds of track per second of real time, right now */
  rate: number
  /** nominal tempo ratio (1 = original speed) */
  tempo: number
  loopOn: boolean
  loopStart: number
  loopEnd: number
  scratching: boolean
  /** where the track would be without the loop roll, slice or slip scratch; NaN when not slipping */
  slipPos: number
  synced: boolean
  /** beat phase error against the sync leader in milliseconds, NaN when not applicable */
  phaseMs: number
}

const FADE_IN = 64
const FADE_OUT = 220

type Held = 'none' | 'roll' | 'slice'

/** One deck's transport and sample reader. Pure DSP: no browser APIs, so it runs in tests as-is. */
export class Deck {
  pcm: Pcm | null = null
  grid: Grid | null = null
  playing = false
  tempo = 1
  keylock = false
  /** pitch change on top of the tempo, as a ratio: TonePlay uses this */
  pitch = 1
  quantize = true
  slip = false
  loopOn = false
  loopStart = 0
  loopEnd = 0
  scratching = false
  synced = false
  syncCorr = 0
  phaseOffset = 0
  /** set when an action should be followed by re-aligning to the sync leader */
  wantsAlign = false
  ended = false

  pos = 0
  rate = 0
  private gain = 0
  private vel = 0
  private scratchTarget = 0
  private spinning = false
  private bend = 0
  private bendTarget = 0
  bending = false

  private held: Held = 'none'
  /** where to go back to after hearing a slice on a paused deck */
  private audition: number | null = null
  private slipOn = false
  private slipPos = 0
  private outer = { on: false, start: 0, end: 0 }

  private tailOn = false
  private tailPos = 0
  private tailRate = 0
  private tailGain = 0

  private stretch = new Stretcher()
  private stretching = false
  private tmp = new Float32Array(2)

  constructor(readonly sr: number) {}

  // ---- helpers -------------------------------------------------------------------------------

  get seconds() {
    return this.pos / this.sr
  }
  get beat() {
    return this.grid ? beatAt(this.grid, this.seconds) : 0
  }
  get effectiveBpm() {
    return this.grid ? this.grid.bpm * this.tempo : 0
  }
  /** True when the deck is simply rolling forward, so phase can be compared and corrected. */
  get steady() {
    return this.playing && !this.scratching && !this.spinning && !this.bending && this.held === 'none' && !this.subBeatLoop
  }
  get isHeld() {
    return this.held !== 'none'
  }
  private get subBeatLoop() {
    if (!this.loopOn || !this.grid) return false
    const beats = (this.loopEnd - this.loopStart) / this.sr / beatLength(this.grid)
    return Math.abs(beats - Math.round(beats)) > 0.02 || beats < 0.98
  }
  private beatFrames(beats: number) {
    return beats * (this.grid ? beatLength(this.grid) : 0.5) * this.sr
  }

  private wrapLoop = (f: number) => {
    if (!this.loopOn || f < this.loopEnd || this.pos >= this.loopEnd) return f
    const len = this.loopEnd - this.loopStart
    return this.loopStart + ((f - this.loopStart) % len)
  }

  /** Let the audio at the current position fade out while playback continues elsewhere. */
  private spawnTail() {
    if (this.gain <= 0) return
    this.tailOn = true
    this.tailPos = this.stretching ? this.stretch.readPos : this.pos
    this.tailRate = this.stretching ? this.stretch.rate : this.rate
    this.tailGain = this.gain
  }

  private jump(frame: number) {
    this.spawnTail()
    this.pos = frame
    this.gain = 0
    this.stretch.reset(frame)
  }

  // ---- loading -------------------------------------------------------------------------------

  load(pcm: Pcm | null, grid: Grid | null) {
    this.spawnTail()
    this.tailOn = false // the old audio is gone
    this.pcm = pcm
    this.grid = grid
    this.playing = this.scratching = this.spinning = this.loopOn = this.slipOn = this.ended = false
    this.held = 'none'
    this.audition = null
    this.pitch = 1
    this.pos = this.rate = this.gain = this.vel = this.bend = this.bendTarget = 0
    this.bending = false
    this.phaseOffset = 0
    this.loopStart = this.loopEnd = 0
    this.stretch.reset(0)
  }

  // ---- transport -----------------------------------------------------------------------------

  play() {
    if (!this.pcm || this.playing) return
    if (this.pos >= this.pcm.frames - 1) this.pos = 0
    this.playing = true
    this.ended = false
    this.spinning = false
    this.gain = 0
    this.stretch.reset(this.pos)
    this.wantsAlign = true
  }

  pause() {
    if (!this.playing) return
    this.releaseHeld()
    if (!this.scratching) this.spawnTail()
    this.playing = false
    if (!this.scratching) {
      this.gain = 0
      this.rate = 0
    }
    this.slipOn = false
  }

  /** `keepPhase` keeps the offset inside the beat, for quantised cue jumps while playing. */
  seek(seconds: number, keepPhase = false) {
    if (!this.pcm) return
    let t = seconds
    if (keepPhase && this.playing && this.quantize && this.grid) t = phaseKeepingTarget(this.grid, this.seconds, seconds)
    const f = Math.min(t * this.sr, this.pcm.frames - 1)
    if (this.held !== 'none') this.releaseHeld()
    if (this.loopOn && (f < this.loopStart - 1 || f >= this.loopEnd)) this.loopOn = false
    this.ended = false
    this.jump(f)
    if (!this.playing) this.rate = 0
    if (!keepPhase || !this.quantize) this.wantsAlign = true
  }

  beatJump(beats: number) {
    if (!this.pcm) return
    const d = this.beatFrames(beats)
    if (this.loopOn) {
      if (this.loopStart + d < 0 || this.loopEnd + d > this.pcm.frames) return
      this.loopStart += d
      this.loopEnd += d
    }
    const f = this.pos + d
    if (f >= this.pcm.frames) return
    // Jumping back past the start keeps the phase by landing on the first beat that fits.
    const min = -this.beatFrames(1)
    this.jump(f < min && this.grid ? f + Math.ceil((min - f) / this.beatFrames(1)) * this.beatFrames(1) : f)
  }

  // ---- jog wheel -----------------------------------------------------------------------------

  scratchStart() {
    if (!this.pcm) return
    if (this.slip && this.playing && !this.slipOn) {
      this.slipOn = true
      this.slipPos = this.pos
    }
    if (this.stretching) {
      this.spawnTail()
      this.gain = 0
    }
    this.scratching = true
    this.spinning = false
    this.scratchTarget = this.pos
    this.vel = this.rate
  }

  /** Move the record by `seconds` of audio (negative = backwards). */
  scratchMove(seconds: number) {
    if (this.scratching) this.scratchTarget += seconds * this.sr
  }

  scratchEnd() {
    if (!this.scratching) return
    this.scratching = false
    this.rate = this.vel
    if (this.slipOn && this.held === 'none') {
      this.slipOn = false
      this.rate = this.tempo
      this.jump(this.slipPos)
    } else {
      this.spinning = true // motor pulls the platter back to speed, or friction stops it
    }
  }

  /** Temporary speed change in the range -1..1 for lining beats up by hand; 0 releases it. */
  setBend(amount: number) {
    this.bendTarget = amount
    if (amount !== 0) this.bending = true
  }

  /** Raise or lower the notes without changing the speed. */
  setTone(semitones: number) {
    const p = Math.pow(2, semitones / 12)
    if (p === this.pitch) return
    if (this.stretching) {
      this.spawnTail()
      this.gain = 0
      this.stretch.reset(this.pos)
    }
    this.pitch = p
  }

  // ---- loops ---------------------------------------------------------------------------------

  setLoop(startSec: number, endSec: number, on: boolean) {
    this.loopStart = Math.max(0, startSec * this.sr)
    this.loopEnd = Math.max(this.loopStart + 0.005 * this.sr, endSec * this.sr)
    if (this.pcm) this.loopEnd = Math.min(this.loopEnd, this.pcm.frames)
    this.loopOn = on && this.loopEnd - this.loopStart > 32
  }

  autoLoop(beats: number) {
    if (!this.pcm) return
    const t = this.quantize && this.grid ? Math.max(0, snapFloor(this.grid, this.seconds, Math.min(1, beats))) : Math.max(0, this.seconds)
    this.setLoop(t, t + this.beatFrames(beats) / this.sr, true)
  }

  /** Resize the active loop from its start; the playhead folds back inside if it is now past the end. */
  resizeLoop(factor: number) {
    const len = (this.loopEnd - this.loopStart) * factor
    if (!this.pcm || len < this.beatFrames(1 / 32) * 0.99 || this.loopStart + len > this.pcm.frames) return
    this.loopEnd = this.loopStart + len
  }

  exitLoop() {
    const sub = this.subBeatLoop
    this.loopOn = false
    if (sub) this.wantsAlign = true
  }

  reloop() {
    if (this.loopEnd <= this.loopStart) return
    this.loopOn = true
    if (this.pos < this.loopStart || this.pos >= this.loopEnd) this.jump(this.loopStart)
  }

  // ---- held performance modes: loop roll and slicer ------------------------------------------

  private beginHeld(kind: Held) {
    if (this.held === 'none') {
      this.outer = { on: this.loopOn, start: this.loopStart, end: this.loopEnd }
      if (!this.slipOn) {
        this.slipOn = true
        this.slipPos = this.pos
      }
    }
    this.held = kind
  }

  rollStart(beats: number) {
    if (!this.pcm || !this.playing) return
    const from = this.held === 'none' ? this.pos : this.slipPos
    this.beginHeld('roll')
    const sec = from / this.sr
    const start = this.quantize && this.grid ? snapFloor(this.grid, sec, Math.min(beats, 1)) * this.sr : from
    this.setHeldLoop(start, this.beatFrames(beats))
    // Keep phase: fold the live position into the roll instead of restarting it.
    const into = (((from - start) % this.beatFrames(beats)) + this.beatFrames(beats)) % this.beatFrames(beats)
    if (Math.abs(this.pos - (this.loopStart + into)) > 1) this.jump(this.loopStart + into)
  }

  /**
   * Repeat `lengthSec` starting at `startSec` until released, then rejoin where the track would be.
   * On a paused deck only the slice sounds, and letting go puts the playhead back.
   */
  sliceStart(startSec: number, lengthSec: number) {
    if (!this.pcm) return
    if (!this.playing) {
      this.audition = this.pos
      this.playing = true
      this.ended = this.spinning = false
      this.gain = 0
    }
    const now = this.held === 'none' ? this.pos : this.slipPos
    this.beginHeld('slice')
    this.setHeldLoop(startSec * this.sr, lengthSec * this.sr)
    let into = 0
    if (this.quantize && this.grid && this.audition === null) {
      const len = lengthSec * this.sr
      into = (((now - this.loopStart) % len) + len) % len
    }
    this.jump(this.loopStart + into)
  }

  private setHeldLoop(start: number, len: number) {
    this.loopStart = Math.max(0, start)
    this.loopEnd = this.loopStart + Math.max(64, len)
    this.loopOn = true
  }

  releaseHeld() {
    if (this.held === 'none') return
    this.held = 'none'
    this.loopOn = this.outer.on
    this.loopStart = this.outer.start
    this.loopEnd = this.outer.end
    this.slipOn = false
    if (this.audition === null) return this.jump(this.slipPos)
    this.jump(this.audition)
    this.audition = null
    this.playing = false
    this.rate = 0
  }

  // ---- render --------------------------------------------------------------------------------

  /** Adds `n` stereo samples to L/R. */
  process(L: Float32Array, R: Float32Array, n: number) {
    const pcm = this.pcm
    if (!pcm) return
    const { sr, tmp } = this
    const w = 90 / sr
    const bendK = 1 - Math.exp(-1 / (0.02 * sr))
    const spinK = 1 - Math.exp(-1 / (0.05 * sr))
    const coastK = 1 - Math.exp(-1 / (0.18 * sr))

    for (let i = 0; i < n; i++) {
      // 1. Work out the speed for this sample.
      this.bend += (this.bendTarget - this.bend) * bendK
      if (this.bending && this.bendTarget === 0 && Math.abs(this.bend) < 1e-4) {
        this.bend = 0
        this.bending = false
      }
      const nominal = this.playing ? this.tempo * (1 + this.bend + this.syncCorr) : 0
      if (this.scratching) {
        this.vel += w * w * (this.scratchTarget - this.pos) - 2 * w * (this.vel - 0)
        this.rate = this.vel
      } else if (this.spinning) {
        this.rate += (nominal - this.rate) * (this.playing ? spinK : coastK)
        if (Math.abs(this.rate - nominal) < 0.002) {
          this.spinning = false
          this.rate = nominal
          if (this.playing) this.wantsAlign = true
        }
      } else this.rate = nominal

      const manual = this.scratching || this.spinning
      const audible = this.playing || manual

      // 2. Key lock engages only for steady playback at a changed tempo.
      const wantStretch = this.playing && !manual && (this.pitch !== 1 || (this.keylock && Math.abs(this.tempo - 1) > 4e-4)) && this.rate > 0.4 && this.rate < 2.5
      if (wantStretch) this.stretch.rate = this.pitch * (this.keylock ? 1 : this.rate)
      if (wantStretch !== this.stretching) {
        this.spawnTail()
        this.stretching = wantStretch
        if (wantStretch) this.stretch.reset(this.pos)
        if (this.tailOn) this.gain = 0
      }

      // 3. Read audio.
      let l = 0
      let r = 0
      if (audible) {
        if (this.gain < 1) this.gain = Math.min(1, this.gain + 1 / FADE_IN)
        if (this.stretching) this.stretch.next(pcm, this.pos, this.wrapLoop, tmp)
        else pcm.read(this.pos, tmp)
        // A stationary record is silent; without this a held platter would output DC.
        const move = manual ? Math.min(1, Math.abs(this.rate) * 12) : 1
        l = tmp[0] * this.gain * move
        r = tmp[1] * this.gain * move
      }
      if (this.tailOn) {
        pcm.read(this.tailPos, tmp)
        l += tmp[0] * this.tailGain
        r += tmp[1] * this.tailGain
        this.tailPos += this.tailRate
        this.tailGain -= 1 / FADE_OUT
        if (this.tailGain <= 0) this.tailOn = false
      }
      L[i] += l
      R[i] += r

      // 4. Advance.
      if (this.slipOn) {
        this.slipPos += this.playing ? this.tempo * (1 + this.syncCorr) : 0
        const o = this.held !== 'none' ? this.outer : { on: this.loopOn, start: this.loopStart, end: this.loopEnd }
        if (o.on && this.slipPos >= o.end) this.slipPos -= o.end - o.start
      }
      if (!audible) continue
      const before = this.pos
      this.pos += this.rate
      if (this.loopOn && this.rate > 0 && this.pos >= this.loopEnd) {
        const len = this.loopEnd - this.loopStart
        const to = this.loopStart + ((this.pos - this.loopStart) % len)
        if (this.scratching) this.scratchTarget -= this.pos - to
        this.jump(to)
      } else if (this.pos < 0 && manual && before >= 0) {
        this.pos = 0
        this.scratchTarget = Math.max(0, this.scratchTarget)
        if (this.rate < 0) this.rate = this.vel = 0
      } else if (this.pos >= pcm.frames) {
        this.pos = pcm.frames
        this.scratchTarget = Math.min(this.scratchTarget, pcm.frames)
        if (this.playing && !this.scratching) {
          this.playing = this.spinning = this.slipOn = false
          this.audition = null
          this.held = 'none'
          this.gain = this.rate = 0
          this.ended = true
        }
      }
    }
  }

  status(phaseMs: number): DeckStatus {
    const { sr } = this
    return {
      loaded: !!this.pcm, playing: this.playing, pos: this.pos / sr, rate: this.rate, tempo: this.tempo,
      loopOn: this.loopOn, loopStart: this.loopStart / sr, loopEnd: this.loopEnd / sr, scratching: this.scratching,
      slipPos: this.slipOn ? this.slipPos / sr : NaN, synced: this.synced, phaseMs,
    }
  }
}

export { snapNearest }
