/** Every bindable action. `d` marks actions that exist once per deck. `hold` actions also get a key-up. */
export interface ActionDef {
  id: string
  label: string
  group: 'Transport' | 'Cues and pads' | 'Loops and jumps' | 'Tempo and sync' | 'Mixer' | 'Effects' | 'Library' | 'App'
  keys: string[]
  hold?: boolean
  /** keep firing while held down */
  repeat?: boolean
}

const deck = (id: string, label: string, group: ActionDef['group'], a: string[], b: string[], more: Partial<ActionDef> = {}): ActionDef[] => [
  { id: id + ':0', label: label + ', deck 1', group, keys: a, ...more },
  { id: id + ':1', label: label + ', deck 2', group, keys: b, ...more },
]

export const ACTIONS: ActionDef[] = [
  { id: 'play:f', label: 'Play or pause the focused deck', group: 'Transport', keys: ['Space'] },
  ...deck('play', 'Play or pause', 'Transport', ['KeyW'], ['KeyO']),
  ...deck('cue', 'Cue', 'Transport', ['KeyQ'], ['KeyP'], { hold: true }),
  { id: 'focus', label: 'Switch focused deck', group: 'Transport', keys: ['Tab'] },
  { id: 'nudgeBack:f', label: 'Nudge backwards', group: 'Transport', keys: ['ArrowLeft'], hold: true },
  { id: 'nudgeFwd:f', label: 'Nudge forwards', group: 'Transport', keys: ['ArrowRight'], hold: true },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): ActionDef => ({ id: `pad:${n - 1}`, label: `Pad ${n} on the focused deck`, group: 'Cues and pads', keys: [`Digit${n}`], hold: true })),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): ActionDef => ({ id: `clearCue:${n - 1}`, label: `Clear hot cue or stop sample ${n}`, group: 'Cues and pads', keys: [`Shift+Digit${n}`] })),
  { id: 'grab:f', label: 'Sample the part you are hearing to a pad', group: 'Cues and pads', keys: ['KeyG'] },
  { id: 'mode-cue:f', label: 'Hot cue pads', group: 'Cues and pads', keys: ['KeyH'] },
  { id: 'mode-tone:f', label: 'TonePlay pads', group: 'Cues and pads', keys: ['KeyT'] },
  { id: 'mode-slicer:f', label: 'Slicer pads', group: 'Cues and pads', keys: ['KeyY'] },
  { id: 'mode-sampler:f', label: 'Sampler pads', group: 'Cues and pads', keys: ['KeyN'] },
  { id: 'padMode:f', label: 'Next pad mode', group: 'Cues and pads', keys: ['KeyM'] },
  { id: 'stopSamples', label: 'Stop all samples', group: 'Cues and pads', keys: ['Shift+KeyM'] },
  ...deck('loop', 'Loop on or off', 'Loops and jumps', ['KeyE'], ['KeyI']),
  { id: 'loopIn:f', label: 'Loop in', group: 'Loops and jumps', keys: ['BracketLeft'] },
  { id: 'loopOut:f', label: 'Loop out', group: 'Loops and jumps', keys: ['BracketRight'] },
  { id: 'loopHalf:f', label: 'Halve loop', group: 'Loops and jumps', keys: ['Minus'] },
  { id: 'loopDouble:f', label: 'Double loop', group: 'Loops and jumps', keys: ['Equal'] },
  { id: 'jumpBack:f', label: 'Beat jump back', group: 'Loops and jumps', keys: ['Comma'] },
  { id: 'jumpFwd:f', label: 'Beat jump forward', group: 'Loops and jumps', keys: ['Period'] },
  ...deck('sync', 'Sync', 'Tempo and sync', ['KeyR'], ['KeyU']),
  { id: 'tempoUp:f', label: 'Tempo up', group: 'Tempo and sync', keys: ['Shift+ArrowUp'], repeat: true },
  { id: 'tempoDown:f', label: 'Tempo down', group: 'Tempo and sync', keys: ['Shift+ArrowDown'], repeat: true },
  { id: 'tempoReset:f', label: 'Tempo back to original', group: 'Tempo and sync', keys: ['Shift+Digit0'] },
  { id: 'quantize:f', label: 'Quantize on or off', group: 'Tempo and sync', keys: ['Shift+KeyQ'] },
  { id: 'keylock:f', label: 'Key lock on or off', group: 'Tempo and sync', keys: ['Shift+KeyK'] },
  { id: 'xfLeft', label: 'Crossfader towards deck 1', group: 'Mixer', keys: ['KeyZ'], repeat: true },
  { id: 'xfRight', label: 'Crossfader towards deck 2', group: 'Mixer', keys: ['KeyX'], repeat: true },
  { id: 'xfCentre', label: 'Crossfader to centre', group: 'Mixer', keys: ['Shift+KeyX'] },
  ...deck('volUp', 'Channel volume up', 'Mixer', ['KeyS'], ['KeyK'], { repeat: true }),
  ...deck('volDown', 'Channel volume down', 'Mixer', ['KeyA'], ['KeyJ'], { repeat: true }),
  ...deck('pfl', 'Headphone cue', 'Mixer', ['KeyD'], ['KeyL']),
  ...['Echo', 'Delay', 'Reverb', 'Flanger', 'Phaser', 'High-pass', 'Low-pass', 'Bitcrusher'].map((n, i): ActionDef => ({ id: `fx:${i}`, label: n + ' on or off', group: 'Effects', keys: [`F${i + 1}`] })),
  { id: 'fxOff', label: 'All effects off', group: 'Effects', keys: ['F9'] },
  { id: 'selUp', label: 'Previous track', group: 'Library', keys: ['ArrowUp'], repeat: true },
  { id: 'selDown', label: 'Next track', group: 'Library', keys: ['ArrowDown'], repeat: true },
  ...deck('load', 'Load selected track', 'Library', ['Shift+KeyA'], ['Shift+KeyB']),
  { id: 'loadFree', label: 'Load selected track on the free deck', group: 'Library', keys: ['Enter'] },
  { id: 'preview', label: 'Preview selected track', group: 'Library', keys: ['KeyV'] },
  { id: 'search', label: 'Search library', group: 'Library', keys: ['Slash'] },
  { id: 'record', label: 'Start or stop recording', group: 'App', keys: ['Shift+KeyR'] },
  { id: 'zoomIn', label: 'Zoom waveform in', group: 'App', keys: ['Shift+Equal'] },
  { id: 'zoomOut', label: 'Zoom waveform out', group: 'App', keys: ['Shift+Minus'] },
  { id: 'help', label: 'Open help', group: 'App', keys: ['Shift+Slash'] },
]

export type Bindings = Record<string, string[]>
export const defaultBindings = (): Bindings => Object.fromEntries(ACTIONS.map((a) => [a.id, a.keys]))

export interface KeyLike {
  code: string
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
}

/** Physical key plus Shift, so bindings work on any keyboard layout. Browser shortcuts are left alone. */
export function chord(e: KeyLike): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey || !e.code || /^(Shift|Control|Alt|Meta|CapsLock|Escape)/.test(e.code)) return null
  return (e.shiftKey ? 'Shift+' : '') + e.code
}

export const actionFor = (b: Bindings, c: string) => ACTIONS.find((a) => b[a.id]?.includes(c))

/** Give `c` to one action, taking it away from any other that had it. */
export function rebind(b: Bindings, id: string, c: string | null): { bindings: Bindings; stolenFrom: string | null } {
  let stolenFrom: string | null = null
  const out: Bindings = {}
  for (const k of Object.keys(b)) {
    if (c && k !== id && b[k].includes(c)) stolenFrom = k
    out[k] = c && k !== id ? b[k].filter((x) => x !== c) : b[k]
  }
  out[id] = c ? [c] : []
  return { bindings: out, stolenFrom }
}

const NAMES: Record<string, string> = {
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=',
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`',
}
export const keyLabel = (c: string) => c.split('+').map((p) => NAMES[p] ?? p.replace(/^Key|^Digit/, '')).join(' + ')

/** True when the user is typing, so shortcuts must stay quiet. */
export function isTyping(el: EventTarget | null): boolean {
  if (!el || !(el as HTMLElement).tagName) return false
  const h = el as HTMLElement
  if (h.isContentEditable || h.tagName === 'TEXTAREA' || h.tagName === 'SELECT') return true
  return h.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'file', 'color'].includes((h as HTMLInputElement).type)
}
