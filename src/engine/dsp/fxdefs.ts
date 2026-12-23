/** Effect catalogue shared by the audio thread and the UI. Every parameter is stored as 0..1. */
export const FX_IDS = ['echo', 'delay', 'reverb', 'flanger', 'phaser', 'hpf', 'lpf', 'crush'] as const
export type FxId = (typeof FX_IDS)[number]

export interface FxParamDef {
  name: string
  hint: string
  def: number
  format: (v: number) => string
}
export interface FxDef {
  id: FxId
  name: string
  hint: string
  params: FxParamDef[]
  /** beat divisions offered, in beats; empty when timing does not apply */
  divs: number[]
  defDiv: number
  divLabel: string
  defWet: number
}
export interface FxUnit {
  on: boolean
  wet: number
  params: number[]
  div: number
  /** routing: deck 1, deck 2, master */
  to: [boolean, boolean, boolean]
}

export const expMap = (v: number, lo: number, hi: number) => lo * Math.pow(hi / lo, v)
export const fmtHz = (h: number) => (h >= 1000 ? (h / 1000).toFixed(h >= 9950 ? 0 : 1) + ' kHz' : Math.round(h) + ' Hz')
const pct = (v: number) => Math.round(v * 100) + '%'

export const crushBits = (v: number) => 16 - v * 13.5
export const crushHold = (v: number) => expMap(v, 1, 40)
export const reverbDecay = (v: number) => expMap(v, 0.4, 12)
export const cutoffHz = (v: number) => expMap(v, 30, 18000)

const ECHO_DIVS = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 4]
const LFO_DIVS = [0.5, 1, 2, 4, 8, 16, 32]

export const FX: Record<FxId, FxDef> = {
  echo: {
    id: 'echo', name: 'Echo', hint: 'Repeats that get darker as they fade. Keeps ringing after you switch it off or close the fader.',
    params: [
      { name: 'Feedback', hint: 'How many repeats', def: 0.55, format: pct },
      { name: 'Tone', hint: 'Brightness of the repeats', def: 0.6, format: (v) => fmtHz(expMap(v, 400, 16000)) },
    ],
    divs: ECHO_DIVS, defDiv: 0.75, divLabel: 'Time', defWet: 0.4,
  },
  delay: {
    id: 'delay', name: 'Delay', hint: 'Clean repeats that bounce between left and right.',
    params: [
      { name: 'Feedback', hint: 'How many repeats', def: 0.45, format: pct },
      { name: 'Width', hint: 'How far the repeats bounce to each side', def: 1, format: pct },
    ],
    divs: ECHO_DIVS, defDiv: 0.5, divLabel: 'Time', defWet: 0.4,
  },
  reverb: {
    id: 'reverb', name: 'Reverb', hint: 'Puts the sound in a large room.',
    params: [
      { name: 'Decay', hint: 'How long the room rings', def: 0.5, format: (v) => reverbDecay(v).toFixed(1) + ' s' },
      { name: 'Damping', hint: 'Softens the bright end of the tail', def: 0.45, format: pct },
      { name: 'Low cut', hint: 'Keeps bass out of the reverb so the mix stays clear', def: 0.4, format: (v) => fmtHz(expMap(v, 20, 1000)) },
    ],
    divs: [], defDiv: 1, divLabel: '', defWet: 0.35,
  },
  flanger: {
    id: 'flanger', name: 'Flanger', hint: 'A sweeping jet-plane whoosh, timed to the beat.',
    params: [
      { name: 'Depth', hint: 'How wide the sweep is', def: 0.7, format: pct },
      { name: 'Feedback', hint: 'How sharp and metallic it sounds', def: 0.6, format: pct },
    ],
    divs: LFO_DIVS, defDiv: 8, divLabel: 'Sweep', defWet: 0.5,
  },
  phaser: {
    id: 'phaser', name: 'Phaser', hint: 'A softer, swirling sweep, timed to the beat.',
    params: [
      { name: 'Depth', hint: 'How wide the sweep is', def: 0.8, format: pct },
      { name: 'Feedback', hint: 'How strong the swirl is', def: 0.5, format: pct },
    ],
    divs: LFO_DIVS, defDiv: 4, divLabel: 'Sweep', defWet: 0.5,
  },
  hpf: {
    id: 'hpf', name: 'High-pass', hint: 'Removes low sounds. Add Sweep to move it in time with the beat.',
    params: [
      { name: 'Cutoff', hint: 'Everything below this is removed', def: 0.45, format: (v) => fmtHz(cutoffHz(v)) },
      { name: 'Resonance', hint: 'Emphasis at the cutoff', def: 0.3, format: pct },
      { name: 'Sweep', hint: 'How far the cutoff moves with the beat', def: 0, format: pct },
    ],
    divs: LFO_DIVS, defDiv: 4, divLabel: 'Sweep', defWet: 1,
  },
  lpf: {
    id: 'lpf', name: 'Low-pass', hint: 'Removes high sounds. Add Sweep to move it in time with the beat.',
    params: [
      { name: 'Cutoff', hint: 'Everything above this is removed', def: 0.55, format: (v) => fmtHz(cutoffHz(v)) },
      { name: 'Resonance', hint: 'Emphasis at the cutoff', def: 0.3, format: pct },
      { name: 'Sweep', hint: 'How far the cutoff moves with the beat', def: 0, format: pct },
    ],
    divs: LFO_DIVS, defDiv: 4, divLabel: 'Sweep', defWet: 1,
  },
  crush: {
    id: 'crush', name: 'Bitcrusher', hint: 'Gritty, low-resolution digital distortion.',
    params: [
      { name: 'Bits', hint: 'Fewer bits, more grit', def: 0.55, format: (v) => crushBits(v).toFixed(1) + ' bit' },
      { name: 'Downsample', hint: 'Lowers the sample rate for a robotic edge', def: 0.35, format: (v) => 'x' + crushHold(v).toFixed(1) },
    ],
    divs: [], defDiv: 1, divLabel: '', defWet: 0.7,
  },
}

export const defaultUnit = (id: FxId): FxUnit => ({
  on: false, wet: FX[id].defWet, params: FX[id].params.map((p) => p.def), div: FX[id].defDiv, to: [true, true, false],
})
export const defaultUnits = () => Object.fromEntries(FX_IDS.map((id) => [id, defaultUnit(id)])) as Record<FxId, FxUnit>

export const fmtDiv = (d: number) =>
  (({ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2', 0.75: '3/4', 1.5: '1 1/2', 0.0625: '1/16', 0.03125: '1/32' }) as Record<number, string>)[d] ?? String(d)
