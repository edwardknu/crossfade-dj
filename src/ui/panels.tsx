import { useEffect, useRef, useState } from 'react'
import { FX, FX_IDS, fmtDiv, type FxId } from '../engine/dsp/fxdefs'
import { rackBeats } from '../engine/dsp/rack'
import type { DeckId } from '../engine/dsp/deckbank'
import * as A from '../state/actions'
import { KITS } from '../demo/kits'
import { engine } from '../state/audio'
import { download, removeRecording, renameRecording } from '../state/library'
import { set, useStore } from '../state/store'
import type { Recording } from '../library/types'
import { Btn, Fader, Icon, ICONS, Knob } from './controls'
import { clock } from './deck'
import { Pads } from './pads'
import { useFrame } from './raf'
import { DECK_COLOR } from './wave'

const FX_COLOR = '#35b5a6'

/** One-tap on/off for every effect, always visible in the dock bar. */
export function FxQuick() {
  const fx = useStore((s) => s.fx)
  return (
    <div className="fxquick" role="group" aria-label="Effects on or off">
      {FX_IDS.map((id) => (
        <Btn key={id} className="tiny" lit={fx[id].on} color={FX_COLOR} hint={`${FX[id].name}: ${FX[id].hint}`} label={`${FX[id].name} on or off`} onDown={() => A.toggleFx(id)}>
          {FX[id].name}
        </Btn>
      ))}
    </div>
  )
}

/** Pulses in time with whichever deck drives the effect, so you can see the beat it follows. */
function BeatLamp({ div, on }: { div: number; on: boolean }) {
  const el = useRef<HTMLElement>(null)
  useFrame(() => {
    if (!el.current || !engine) return
    const d = engine.leader
    const st = engine.status[d]
    const g = useStore.getState().decks[d].track?.grid
    let v = 0
    if (on && st.playing && g) {
      const beat = ((st.pos - g.anchor) * g.bpm) / 60
      v = 1 - ((((beat / div) % 1) + 1) % 1)
    }
    el.current.style.opacity = String(0.15 + 0.85 * v * v)
  })
  return <i className="beatlamp" ref={el} aria-hidden />
}

function FxUnitView({ id, i }: { id: FxId; i: number }) {
  const u = useStore((s) => s.fx[id])
  const def = FX[id]
  const route = (k: 0 | 1 | 2) => A.setFx(id, { to: u.to.map((v, j) => (j === k ? !v : v)) as typeof u.to })
  return (
    <article className={`fx ${u.on ? 'on' : ''}`} aria-label={def.name}>
      <header>
        <Btn className="fx-name" lit={u.on} color={FX_COLOR} hint={def.hint} onDown={() => A.toggleFx(id)}>
          {def.name}
          {def.divs.length > 0 && <BeatLamp div={Math.max(0.5, u.div)} on={u.on} />}
        </Btn>
        <Btn className="icon" label={`Move ${def.name} earlier in the chain`} hint="Earlier in the chain" disabled={i === 0} onDown={() => A.moveFx(id, -1)}>
          <Icon d={ICONS.left} size={12} />
        </Btn>
        <Btn className="icon" label={`Move ${def.name} later in the chain`} hint="Later in the chain" disabled={i === FX_IDS.length - 1} onDown={() => A.moveFx(id, 1)}>
          <Icon d={ICONS.right} size={12} />
        </Btn>
      </header>
      <div className="fx-knobs">
        <Knob label="Wet" name={`${def.name} wet/dry`} min={0} max={1} reset={def.defWet} value={u.wet} color={FX_COLOR} format={(v) => Math.round(v * 100) + '%'} hint="Balance between the original sound and the effect" onChange={(wet) => A.setFx(id, { wet })} />
        {def.params.map((p, k) => (
          <Knob key={p.name} label={p.name} name={`${def.name} ${p.name}`} min={0} max={1} reset={p.def} value={u.params[k]} format={p.format} hint={p.hint} onChange={(v) => A.setFxParam(id, k, v)} />
        ))}
      </div>
      <div className="fx-foot">
        <div className="fx-to" role="group" aria-label={`${def.name} applies to`}>
          <Btn className="tiny" lit={u.to[0]} color={DECK_COLOR[0]} hint="Apply to deck 1" onDown={() => route(0)}>1</Btn>
          <Btn className="tiny" lit={u.to[1]} color={DECK_COLOR[1]} hint="Apply to deck 2" onDown={() => route(1)}>2</Btn>
          <Btn className="tiny" lit={u.to[2]} hint="Apply to the whole mix, samples included" onDown={() => route(2)}>Master</Btn>
        </div>
        {def.divs.length > 0 && (
          <div className="fx-div" title={`${def.divLabel} in beats`}>
            <Btn className="icon" label="Shorter" onDown={() => A.setFx(id, { div: def.divs[Math.max(0, def.divs.indexOf(u.div) - 1)] })}>
              <Icon d={ICONS.minus} size={12} />
            </Btn>
            <span>
              {fmtDiv(u.div)} {u.div > 1 && u.div !== 1.5 ? 'beats' : 'beat'}
            </span>
            <Btn className="icon" label="Longer" onDown={() => A.setFx(id, { div: def.divs[Math.min(def.divs.length - 1, def.divs.indexOf(u.div) + 1)] })}>
              <Icon d={ICONS.plus} size={12} />
            </Btn>
          </div>
        )}
      </div>
    </article>
  )
}

/** The three effects behind FX ON, DEPTH and BEAT on the board. */
function RackView({ d }: { d: DeckId }) {
  const r = useStore((s) => s.racks[d])
  const L = d ? '2' : '1'
  return (
    <article className={`fx ${r.on ? 'on' : ''}`} aria-label={`Deck ${L} rack`}>
      <header>
        <Btn className="fx-name" lit={r.on} color={DECK_COLOR[d]} hint="The board's FX ON button for this deck" onDown={() => A.toggleRack(d)}>
          Deck {L} rack
        </Btn>
      </header>
      <div className="rack-slots">
        {r.slots.map((s, i) => (
          <div key={i}>
            <Btn className="tiny" lit={s.on} color={FX_COLOR} label={`Rack effect ${i + 1}, deck ${L}`} hint="Use this effect when the rack is on" onDown={() => A.setSlot(d, i, { on: !s.on })}>{i + 1}</Btn>
            <select aria-label={`Choose rack effect ${i + 1}, deck ${L}`} value={s.id} onChange={(e) => A.setSlot(d, i, { id: e.target.value as FxId })}>
              {FX_IDS.map((id) => <option key={id} value={id} disabled={id !== s.id && r.slots.some((x) => x.id === id)}>{FX[id].name}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="fx-knobs">
        <Knob label="Depth" name={`Rack depth, deck ${L}`} min={0} max={1} reset={0.5} value={r.depth} color={FX_COLOR} format={(v) => Math.round(v * 100) + '%'} hint="How strong the effects are" onChange={(depth) => A.setRack(d, { depth })} />
        <Knob label="Beat" name={`Rack beat, deck ${L}`} min={0} max={1} reset={0.5} value={r.beat} color={FX_COLOR} format={(v) => fmtDiv(rackBeats(v))} hint="Length of the effects' cycle, in beats" onChange={(v) => A.setMacro(d, v)} />
      </div>
    </article>
  )
}

export function EffectsPanel({ racks = true }: { racks?: boolean }) {
  const order = useStore((s) => s.fxOrder)
  return (
    <div className="fxrack">
      {racks && <RackView d={0} />}
      {racks && <RackView d={1} />}
      {order.map((id, i) => (
        <FxUnitView key={id} id={id} i={i} />
      ))}
    </div>
  )
}

export function SamplerPanel() {
  const m = useStore((s) => s.mixer)
  const [kit, setKit] = useState(KITS[0].id)
  const show = () => ([0, 1] as const).forEach((d) => A.setPadMode(d, 'sampler'))
  return (
    <div className="samplerpanel">
      <div className="sampler-side">
        <Knob label="Samples" name="Sampler volume" min={0} max={1} reset={0.8} value={m.sampler} format={(v) => Math.round(v * 100) + '%'} onChange={(sampler) => A.patchMixer({ sampler })} />
        <div className="kit-to"><Btn lit={m.samplerCue} color="#f2a23a" hint="Hear samples in the headphones" onDown={() => A.patchMixer({ samplerCue: !m.samplerCue })}>
          <Icon d={ICONS.phones} size={14} /> Cue
        </Btn>
        <Btn onDown={() => engine.sampler.stopAll()}>Stop all</Btn></div>
        <select aria-label="Built-in kit" title={KITS.find((k) => k.id === kit)!.about} value={kit} onChange={(e) => setKit(e.target.value)}>
          {KITS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <div className="kit-to">
          <Btn label="Sample the song on deck 1" hint="Put the beats playing now, or the running loop, on a pad of deck 1. The loop size sets how many." color={DECK_COLOR[0]} onDown={() => void A.grabPart(0)}>Grab from 1</Btn>
          <Btn label="Sample the song on deck 2" hint="Put the beats playing now, or the running loop, on a pad of deck 2. The loop size sets how many." color={DECK_COLOR[1]} onDown={() => void A.grabPart(1)}>Grab from 2</Btn>
        </div>
        <div className="kit-to">
          <Btn label="Load kit on deck 1 pads" hint="Put this kit on deck 1's sampler pads" color={DECK_COLOR[0]} onUp={() => void A.loadKit(kit, 0)}>Load to 1</Btn>
          <Btn label="Load kit on deck 2 pads" hint="Put this kit on deck 2's sampler pads" color={DECK_COLOR[1]} onUp={() => void A.loadKit(kit, 1)}>Load to 2</Btn>
        </div>
        <Btn hint="Switch both decks' pads to the sampler" onDown={show}>Show on deck pads</Btn>
      </div>
      <SampleBank bank={0} />
      <SampleBank bank={1} />
    </div>
  )
}

export function SampleBank({ bank }: { bank: 0 | 1 }) {
  const samples = useStore((s) => s.samples)
  const playing = useStore((s) => s.samplesPlaying)
  return (
    <div className="samplebank" aria-label={`Sample bank ${bank ? '2' : '1'}`}>
      {Array.from({ length: 8 }, (_, i) => {
        const slot = bank * 8 + i
        const s = samples[slot]
        return (
          <div className="sampleslot" key={slot}>
            <Btn className={`pad ${s ? 'has' : ''}`} color="#9a6be0" lit={playing[slot]} disabled={!s} label={`Sample ${i + 1}, deck ${bank ? '2' : '1'}: ${s?.name ?? 'empty'}`} onDown={() => A.triggerSample(slot)}>
              <b>{s?.name ?? i + 1}</b>
              <small>{s ? (s.loop ? 'loop' : 'one-shot') : 'Empty'}</small>
            </Btn>
            {s && <Fader axis="x" ticks={5} value={s.volume} reset={0.8} name={`${s.name} volume`} onChange={(volume) => void A.patchSample(slot, { volume })} />}
          </div>
        )
      })}
    </div>
  )
}

const mb = (n: number) => (n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(1) + ' MB')

export function RecordingsPanel() {
  const list = useStore((s) => s.recordings)
  const [open, setOpen] = useState<string | null>(null)
  if (!list.length)
    return (
      <div className="empty">
        <p>No recordings yet. Press Record at the top of the screen to capture your mix.</p>
      </div>
    )
  return (
    <ul className="recs">
      {list.map((r) => (
        <li key={r.id}>
          <input aria-label="Recording name" defaultValue={r.name} onBlur={(e) => e.target.value.trim() && renameRecording(r.id, e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          <span className="num">{clock(r.seconds)}</span>
          <span className="num">{mb(r.size)}</span>
          <span>{r.ext.toUpperCase()}</span>
          {open === r.id ? <Player r={r} /> : <button className="link" onClick={() => setOpen(r.id)}>Play</button>}
          <button className="link" onClick={() => download(r.blob, `${r.name.replace(/[\\/:*?"<>|]/g, '-')}.${r.ext}`)}>Download</button>
          <button
            className="link"
            onClick={() => set({ dialog: { kind: 'confirm', title: 'Delete this recording?', body: `"${r.name}" will be removed from this browser. Copies you downloaded are not affected.`, yes: 'Delete', run: () => removeRecording(r.id) } })}
          >
            Delete
          </button>
        </li>
      ))}
    </ul>
  )
}

function Player({ r }: { r: Recording }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const u = URL.createObjectURL(r.blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [r.blob])
  return url ? <audio controls autoPlay src={url} /> : null
}

export function PadsBoth() {
  return (
    <div className="pads-both">
      <Pads d={0} />
      <Pads d={1} />
    </div>
  )
}
