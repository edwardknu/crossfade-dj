import { useEffect, useState } from 'react'
import type { DeckId } from '../engine/dsp/deckbank'
import { fmtDiv } from '../engine/dsp/fxdefs'
import { CUE_COLORS } from '../library/types'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { PAD_MODES, useStore, type PadMode } from '../state/store'
import { FX } from '../engine/dsp/fxdefs'
import { Btn, Choice, Fader, Icon } from './controls'
import { clock, letter } from './deck'
import { pickWithInput } from './files'

const MODES: { v: PadMode; label: string; long?: string; hint: string }[] = [
  { v: 'cue', label: 'Hot cue', hint: 'Save spots in the track and jump to them' },
  { v: 'roll', label: 'Roll', long: 'Loop roll', hint: 'Hold for a stutter; the track carries on underneath' },
  { v: 'slicer', label: 'Slicer', hint: 'Play the current bars in any order' },
  { v: 'sampler', label: 'Sampler', hint: 'Fire your own sounds over the mix' },
  { v: 'tone', label: 'TonePlay', hint: 'Play the last hot cue at different notes' },
  { v: 'fx', label: 'Effects', hint: "Switch and change this deck's three effects" },
  { v: 'sliceloop', label: 'Slice loop', long: 'Slicer loop', hint: 'Slicer that keeps going round the same section' },
  { v: 'jump', label: 'Jump', long: 'Beat jump', hint: 'Jump back or forward by whole beats' },
]

/** `flat`: the software window's version, with one menu for all eight modes. */
export function Pads({ d, flat }: { d: DeckId; flat?: boolean }) {
  const k = useStore((s) => s.decks[d])
  const [menu, setMenu] = useState<number | null>(null)
  const second = PAD_MODES.indexOf(k.padMode) >= 4
  useEffect(() => setMenu(null), [k.padMode, k.track?.id, k.padEdit])
  const step = (by: 1 | 7) => A.setPadMode(d, PAD_MODES[(PAD_MODES.indexOf(k.padMode) + by) % 8])
  const canEdit = k.padMode === 'cue' || k.padMode === 'sampler'
  return (
    <div className={`pads pads-${k.padMode}`}>
      <div className="pads-bar">
        {flat && (
          <div className="pad-mode">
            <Btn className="icon" label={`Previous pad mode, deck ${letter(d)}`} hint="Previous pad mode" onDown={() => step(7)}><Icon d="M18 6l-9 6 9 6zM6 6v12" size={12} fill /></Btn>
            <select aria-label={`Pad mode, deck ${letter(d)}`} title={MODES.find((m) => m.v === k.padMode)!.hint} value={k.padMode} onChange={(e) => A.setPadMode(d, e.target.value as PadMode)}>
              {MODES.map((m) => <option key={m.v} value={m.v}>{m.long ?? m.label}</option>)}
            </select>
            <Btn className="icon" label={`Next pad mode, deck ${letter(d)}`} hint="Next pad mode" onDown={() => step(1)}><Icon d="M6 6l9 6-9 6zM18 6v12" size={12} fill /></Btn>
          </div>
        )}
        {!flat && <><Choice name={`Pad mode, deck ${letter(d)}`} value={k.padMode} options={second ? MODES.slice(4) : MODES.slice(0, 4)} onChange={(v) => A.setPadMode(d, v)} />
        <Btn className="tiny" lit={second} hint="The other four pad modes: TonePlay, Effects, Slice loop and Jump" label={`More pad modes, deck ${letter(d)}`} onDown={() => A.setPadMode(d, PAD_MODES[(PAD_MODES.indexOf(k.padMode) + 4) % 8])}>
          More
        </Btn></>}
        {canEdit && (
          <Btn className="tiny" lit={k.padEdit} hint={k.padMode === 'cue' ? 'Then tap a pad to recolour, rename, move or delete it' : 'Then tap a pad to load, loop, set volume or clear it'} onDown={() => A.patchDeck(d, { padEdit: !k.padEdit })}>
            Edit
          </Btn>
        )}
        {(k.padMode === 'slicer' || k.padMode === 'sliceloop') && (
          <Btn className="tiny" hint="How many beats the eight slices cover" label={`Slicer length ${k.sliceBeats} beats`} onDown={() => A.patchDeck(d, { sliceBeats: k.sliceBeats >= 32 ? 4 : k.sliceBeats * 2 })}>
            {k.sliceBeats} beats
          </Btn>
        )}
        {k.padMode === 'sampler' && (
          <Btn className="tiny" hint="Stop every sample" onDown={() => engine.sampler.stopAll()}>
            Stop all
          </Btn>
        )}
      </div>
      <div className="pad-grid">
        {Array.from({ length: 8 }, (_, i) => (
          <Pad key={i} d={d} i={i} flat={flat} onMenu={() => setMenu(i)} />
        ))}
        {menu !== null && k.padMode === 'cue' && k.track?.hotCues[menu] && <CueMenu d={d} i={menu} close={() => setMenu(null)} />}
        {menu !== null && k.padMode === 'sampler' && <SampleMenu d={d} slot={d * 8 + menu} close={() => setMenu(null)} />}
      </div>
    </div>
  )
}

/** What a pad says and how it is lit in the current mode. */
export function usePadFace(d: DeckId, i: number) {
  const mode = useStore((s) => s.decks[d].padMode)
  const held = useStore((s) => s.decks[d].held.includes(i))
  const cue = useStore((s) => s.decks[d].track?.hotCues[i] ?? null)
  const loaded = useStore((s) => !!s.decks[d].track)
  const playing = useStore((s) => s.decks[d].playing)
  const hasGrid = useStore((s) => !!s.decks[d].track?.grid)
  const slot = d * 8 + i
  const sample = useStore((s) => s.samples[slot])
  const tone = useStore((s) => s.decks[d].tone)
  const rack = useStore((s) => s.racks[d])
  const sounding = useStore((s) => s.samplesPlaying[slot])
  let color = '#e8c93a'
  let lit = held
  let top = String(i + 1)
  let sub = ''
  let off = !loaded
  if (mode === 'cue') {
    color = cue?.color ?? CUE_COLORS[i]
    lit = !!cue
    top = cue ? cue.name || String(i + 1) : String(i + 1)
    sub = cue ? clock(cue.pos, true) + (cue.end ? ' loop' : '') : loaded ? 'Set' : ''
  } else if (mode === 'roll') {
    color = '#35b5a6'
    top = fmtDiv(A.ROLL_SIZES[i])
    sub = 'beat'
    off = !playing
  } else if (mode === 'slicer' || mode === 'sliceloop') {
    sub = 'slice'
    off = !hasGrid
  } else if (mode === 'tone') {
    color = '#e06a9f'
    const t = A.TONES[i]
    lit = tone === t
    top = t ? (t > 0 ? '+' : '−') + Math.abs(t) : 'Original'
    sub = 'note'
  } else if (mode === 'jump') {
    top = (A.JUMPS[i] > 0 ? '+' : '−') + Math.abs(A.JUMPS[i])
    sub = 'beats'
  } else if (mode === 'fx') {
    color = '#35b5a6'
    off = i === 7
    lit = i < 3 && rack.on && rack.slots[i].on
    top = i < 3 ? FX[rack.slots[i].id].name : i === 3 ? 'Show' : i < 7 ? `Swap ${i - 3}` : '8'
    sub = i < 3 ? `effect ${i + 1}` : i === 3 ? 'effects' : i < 7 ? 'effect' : ''
  } else {
    color = '#9a6be0'
    lit = sounding
    top = sample?.name ?? String(i + 1)
    sub = sample ? (sample.loop ? 'loop' : 'one-shot') : 'Load'
    off = false
  }
  return { mode, color, lit, top, sub, off, cue, sample }
}

function Pad({ d, i, flat, onMenu }: { d: DeckId; i: number; flat?: boolean; onMenu: () => void }) {
  const { mode, color, lit, top, sub, off, cue, sample } = usePadFace(d, i)
  const edit = useStore((s) => s.decks[d].padEdit)
  const slot = d * 8 + i
  const down = () => {
    if (mode === 'cue' && edit && cue) onMenu()
    else if (mode === 'sampler' && (edit || !sample)) {
      if (sample) onMenu()
    } else A.padDown(d, i)
  }
  return (
    <Btn
      className={`pad ${mode === 'cue' && cue ? 'has' : ''} ${mode === 'sampler' && sample ? 'has' : ''}`}
      lit={lit} color={color} disabled={off} label={`Pad ${i + 1}, deck ${letter(d)}: ${top} ${sub}`} onDown={down}
      // File pickers only open from a completed tap, so loading waits for release.
      onUp={() => (mode === 'sampler' && !sample ? void load(slot) : A.padUp(d, i))}
      onAlt={() => (mode === 'cue' && cue ? A.editHotCue(d, i, null) : mode === 'sampler' && sample && onMenu())}
    >
      <b>{top}</b>
      <small>{sub}</small>
      {flat && mode === 'cue' && cue && (
        <span className="pad-x" aria-hidden title="Delete this hot cue" onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); if (e.button === 0) A.editHotCue(d, i, null) }}>×</span>
      )}
    </Btn>
  )
}

async function load(slot: number) {
  const [f] = await pickWithInput({ multiple: false })
  if (f) await A.loadSample(slot, f, f.name.replace(/\.[^.]+$/, '').slice(0, 24))
}

function CueMenu({ d, i, close }: { d: DeckId; i: number; close: () => void }) {
  const cue = useStore((s) => s.decks[d].track?.hotCues[i])
  if (!cue) return null
  return (
    <div className="pad-menu" role="dialog" aria-label={`Hot cue ${i + 1}`}>
      <div className="swatches">
        {CUE_COLORS.map((c) => (
          <button key={c} type="button" aria-label="Colour" className={c === cue.color ? 'on' : ''} style={{ background: c }} onClick={() => A.editHotCue(d, i, { color: c })} />
        ))}
      </div>
      <input aria-label="Name" placeholder="Name, such as Drop" maxLength={14} value={cue.name ?? ''} onChange={(e) => A.editHotCue(d, i, { name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && close()} />
      <div className="row">
        <Btn onDown={() => { A.moveHotCueHere(d, i); close() }} hint="Move this cue to the playhead">Move to playhead</Btn>
        <Btn onDown={() => { A.editHotCue(d, i, null); close() }}>Delete</Btn>
        <Btn onDown={close}>Done</Btn>
      </div>
    </div>
  )
}

function SampleMenu({ d, slot, close }: { d: DeckId; slot: number; close: () => void }) {
  const s = useStore((x) => x.samples[slot])
  if (!s) return null
  return (
    <div className="pad-menu" role="dialog" aria-label={`Sample ${(slot % 8) + 1}, deck ${letter(d)}`}>
      <strong>{s.name}</strong>
      <label className="hfader">
        Volume
        <Fader axis="x" value={s.volume} name="Sample volume" reset={0.8} onChange={(volume) => void A.patchSample(slot, { volume })} />
      </label>
      <div className="row">
        <Btn lit={s.loop} hint="Keep repeating until tapped again" onDown={() => void A.patchSample(slot, { loop: !s.loop })}>Loop</Btn>
        <Btn onUp={() => void load(slot).then(close)}>Replace</Btn>
        <Btn onDown={() => { A.clearSample(slot); close() }}>Clear</Btn>
        <Btn onDown={close}>Done</Btn>
      </div>
    </div>
  )
}
