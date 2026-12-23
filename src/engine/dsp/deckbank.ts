import { Deck, Pcm, type DeckStatus } from './deck'
import { beatLength, matchTempo, phaseError, type Grid } from './grid'

export type DeckId = 0 | 1

export type DeckCommand =
  | { t: 'load'; d: DeckId; channels: Int16Array[]; gain: number; grid: Grid | null }
  | { t: 'unload'; d: DeckId }
  | { t: 'grid'; d: DeckId; grid: Grid | null }
  | { t: 'play' | 'pause' | 'scratchStart' | 'scratchEnd' | 'loopExit' | 'reloop' | 'heldEnd' | 'align' | 'lead'; d: DeckId }
  | { t: 'seek'; d: DeckId; pos: number; keepPhase?: boolean }
  | { t: 'cuePlay'; d: DeckId; pos: number }
  | { t: 'cueReturn'; d: DeckId; pos: number }
  | { t: 'tempo' | 'bend' | 'scratchMove' | 'beatJump' | 'autoLoop' | 'loopResize' | 'roll'; d: DeckId; v: number }
  | { t: 'loop'; d: DeckId; start: number; end: number; on: boolean; jump?: boolean }
  | { t: 'slice'; d: DeckId; start: number; len: number }
  | { t: 'tone'; d: DeckId; v: number; pos?: number }
  | { t: 'opt'; d: DeckId; key: 'keylock' | 'quantize' | 'slip'; on: boolean }
  | { t: 'sync'; d: DeckId; on: boolean }
  | { t: 'barSync'; on: boolean }

/** Tempo and beat position published for the effects, which run on the same audio thread. */
export interface BeatClock {
  bpm: [number, number]
  beat: [number, number]
  running: [boolean, boolean]
  leader: DeckId
}

/** Both decks plus the sync logic between them, advanced together so alignment is sample-accurate. */
export class DeckBank {
  readonly decks: [Deck, Deck]
  readonly clock: BeatClock = { bpm: [120, 120], beat: [0, 0], running: [false, false], leader: 0 }
  barSync = false
  private phase: [number, number] = [NaN, NaN]
  /** PCM buffers no longer needed; handed back so they are freed off the audio thread. */
  retired: Int16Array[] = []

  constructor(readonly sr: number) {
    this.decks = [new Deck(sr), new Deck(sr)]
  }

  handle(c: DeckCommand) {
    if (c.t === 'barSync') {
      this.barSync = c.on
      return
    }
    const d = this.decks[c.d]
    switch (c.t) {
      case 'load':
        if (d.pcm) this.retired.push(...d.pcm.channels)
        d.load(new Pcm(c.channels, c.gain), c.grid)
        break
      case 'unload':
        if (d.pcm) this.retired.push(...d.pcm.channels)
        d.load(null, null)
        d.synced = false
        break
      case 'grid':
        d.grid = c.grid
        d.wantsAlign = true
        break
      case 'play': d.play(); break
      case 'pause': d.pause(); break
      case 'scratchStart': d.scratchStart(); break
      case 'scratchEnd': d.scratchEnd(); break
      case 'scratchMove': d.scratchMove(c.v); break
      case 'loopExit': d.exitLoop(); break
      case 'reloop': d.reloop(); break
      case 'heldEnd': d.releaseHeld(); break
      case 'lead': this.clock.leader = c.d; break
      case 'tone':
        d.setTone(c.v)
        if (c.pos !== undefined) {
          d.seek(c.pos, true)
          d.play()
        }
        break
      case 'align':
        d.phaseOffset = 0
        d.wantsAlign = true
        break
      case 'seek': d.seek(c.pos, c.keepPhase); break
      case 'cuePlay': d.seek(c.pos); d.play(); break
      case 'cueReturn': d.pause(); d.seek(c.pos); break
      case 'tempo':
        d.synced = false
        d.syncCorr = 0
        d.tempo = Math.min(4, Math.max(0.05, c.v))
        break
      case 'bend': d.setBend(c.v); break
      case 'beatJump': d.beatJump(c.v); break
      case 'autoLoop': d.autoLoop(c.v); break
      case 'loopResize': d.resizeLoop(c.v); break
      case 'roll': d.rollStart(c.v); break
      case 'loop':
        d.setLoop(c.start, c.end, c.on)
        if (c.jump) d.seek(c.start, true)
        // A phase-keeping jump can land a hair before the loop, which would have switched it off.
        if (c.on) d.setLoop(c.start, c.end, true)
        break
      case 'slice': d.sliceStart(c.start, c.len); break
      case 'opt': d[c.key] = c.on; break
      case 'sync':
        d.synced = c.on
        d.syncCorr = 0
        d.phaseOffset = 0
        if (c.on) {
          this.decks[1 - c.d].synced = false
          this.decks[1 - c.d].syncCorr = 0
          d.wantsAlign = true
        }
        break
    }
  }

  process(out: Float32Array[][], n: number) {
    this.sync(0)
    this.sync(1)
    for (let i = 0; i < 2; i++) this.decks[i].process(out[i][0], out[i][1], n)
    this.publish()
  }

  private sync(i: DeckId) {
    const f = this.decks[i]
    const m = this.decks[1 - i]
    this.phase[i] = NaN
    f.syncCorr = 0
    if (!f.synced || !f.pcm || !m.pcm || !f.grid || !m.grid) {
      f.wantsAlign = false
      return
    }
    const { factor, tempo } = matchTempo(m.effectiveBpm, f.grid.bpm)
    f.tempo = tempo
    if (!m.playing || !f.playing) {
      if (!f.playing) f.wantsAlign = false
      return
    }
    if (!m.steady) return
    const measure = (every: number) => phaseError(m.beat, f.beat, factor, every)
    const beatSec = beatLength(f.grid)

    if (f.bending) {
      // The DJ is lining this deck up by ear. Whatever they leave it at becomes the new target.
      f.phaseOffset = measure(1)
      this.phase[i] = f.phaseOffset * beatSec * 1000
      return
    }
    if (!f.steady) return
    if (f.wantsAlign) {
      f.wantsAlign = false
      const err = measure(this.barSync ? 4 : 1) - f.phaseOffset
      if (Math.abs(err) * beatSec > 0.0005) {
        const to = f.seconds + err * beatSec
        const wasLoop = f.loopOn
        f.seek(to)
        // seek() asks for another alignment; this was it.
        f.wantsAlign = false
        if (wasLoop && !f.loopOn) f.loopOn = to < f.loopEnd / this.sr
      }
    }
    const e = measure(1)
    this.phase[i] = e * beatSec * 1000
    // Gentle continuous correction for anything left over: at most 2%, too small to hear as pitch.
    const errSec = (e - f.phaseOffset) * beatSec
    if (Math.abs(errSec) > 1e-5) f.syncCorr = Math.max(-0.02, Math.min(0.02, errSec * 4))
  }

  private publish() {
    const c = this.clock
    for (let i = 0; i < 2; i++) {
      const d = this.decks[i]
      c.running[i] = d.playing
      if (d.grid) c.bpm[i] = d.effectiveBpm
      c.beat[i] = d.beat
    }
    if (this.decks[0].synced) c.leader = 1
    else if (this.decks[1].synced) c.leader = 0
    else if (c.running[1 - c.leader] && !c.running[c.leader]) c.leader = (1 - c.leader) as DeckId
  }

  status(): DeckStatus[] {
    return this.decks.map((d, i) => d.status(this.phase[i]))
  }
}
