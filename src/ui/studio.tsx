import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { camelot, keyColor, keyName, openKey } from '../analysis/key'
import type { DeckId } from '../engine/dsp/deckbank'
import { FX, FX_IDS, fmtDiv, type FxId } from '../engine/dsp/fxdefs'
import { slotBeats } from '../engine/dsp/rack'
import { eqLabel, faderGain, filterFreqs, fmtDb, trimDb } from '../engine/mixer'
import { fmtHz } from '../engine/dsp/fxdefs'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { get, LOOKS, patchLook, set, useStore, type Dock, type Look } from '../state/store'
import { Btn, Fader, Icon, ICONS, Knob } from './controls'
import { Cover } from './cover'
import { clock, DropDeck, GridPanel, keyText, letter, Live } from './deck'
import { useJog } from './jog'
import { Library } from './library'
import { Meter } from './mixer'
import { Pads } from './pads'
import { EffectsPanel, RecordingsPanel, SampleBank, SamplerPanel } from './panels'
import { useCanvas, useFrame } from './raf'
import { Overview, ScrollWave } from './wave'
import { useWin } from './windows'

/**
 * The software window for big screens. It is arranged like DJUCED, the program that comes with the Inpulse
 * boards, so what you learn here carries over: menu bar, effects, waveforms, decks with the mixer between them,
 * and the browser underneath.
 */
const BLUE = '#1aa3f5'
const pct = (v: number) => Math.round(v * 100) + '%'

// ---- menu bar ----------------------------------------------------------------------------------

const LOOK_NAMES: Record<Look['mode'], string> = {
  horizontal: '2 decks horizontal', vertical: '2 decks vertical', samplers: '2 decks + samplers', browser: 'Browser', prepare: 'Prepare',
}
const vol = (v: number) => (v <= 0 ? 'Off' : fmtDb(20 * Math.log10(faderGain(v))))

/** Level going to the speakers, left over right. */
function MasterBar() {
  const el = useRef<HTMLDivElement>(null)
  const hold = useRef([0, 0])
  useFrame(() => {
    if (!engine || !el.current) return
    engine.levels.master.forEach((v, i) => {
      hold.current[i] = Math.max(v, hold.current[i] * 0.93)
      const db = hold.current[i] > 1e-4 ? 20 * Math.log10(hold.current[i]) : -60
      ;(el.current!.children[i] as HTMLElement).style.setProperty('--v', String(Math.max(0, Math.min(1, (db + 40) / 42))))
    })
    el.current.classList.toggle('held', engine.levels.reduction < 0.98)
  })
  return <div className="st-level" ref={el} title="Level going to the speakers. Turns red when it is too loud and has to be held back: lower the gain knobs."><i /><i /></div>
}

function Clock() {
  const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const [t, setT] = useState(now)
  useEffect(() => {
    const id = setInterval(() => setT(now()), 5000)
    return () => clearInterval(id)
  }, [])
  return <span className="st-clock num">{t}</span>
}

export function StudioTop({ rec, tools }: { rec: ReactNode; tools: ReactNode }) {
  const look = useStore((s) => s.look)
  const m = useStore((s) => s.mixer)
  const output = useStore((s) => s.settings.output)
  const locked = useStore((s) => s.audio === 'locked')
  const bare = look.mode === 'browser' || look.mode === 'prepare'
  return (
    <header className="top st-top">
      <select aria-label="Window layout" title="Choose what this window shows" value={look.mode} onChange={(e) => patchLook({ mode: e.target.value as Look['mode'] })}>
        {LOOKS.map((k) => <option key={k} value={k}>{LOOK_NAMES[k]}</option>)}
      </select>
      <Btn className="cap" lit={look.fx && !bare} disabled={bare} label="Show effects" hint="Show or hide the effects" onDown={() => patchLook({ fx: !look.fx })}>FX</Btn>
      <Btn className="cap" lit={look.mixer && !bare} disabled={bare} label="Show mixer" hint="Show or hide the mixer and crossfader. Your board has them too." onDown={() => patchLook({ mixer: !look.mixer })}>MIXER</Btn>
      {rec}
      <h1>Crossfade</h1>
      {locked && <button className="unlock" onClick={() => void engine.resume()}>Tap to turn sound on</button>}
      <div className="top-right">
        <div className="st-knobs" title="Headphones">
          <Icon d={ICONS.phones} size={15} />
          <Knob label="Cue/Mix" name="Headphone blend" size={22} value={m.cueMix} min={0} max={1} reset={0} color={BLUE} format={(v) => (v < 0.02 ? 'Cue' : v > 0.98 ? 'Mix' : pct(v) + ' mix')} hint="What the headphones play: decks with CUE lit, the mix, or a blend" onChange={(cueMix) => A.patchMixer({ cueMix })} />
          <Knob label="Vol" name="Headphone volume" size={22} value={m.phones} min={0} max={1} reset={0.7} color={BLUE} format={vol} hint="Headphone volume" onChange={(phones) => A.patchMixer({ phones })} />
          {output === 'single' && (
            <Btn className="tiny" lit={m.monitor === 'cue'} color="#ff9d1e" label="Speakers play" hint="With one output, your speakers can play either the mix or what the headphones would. Recording always gets the mix." onDown={() => A.patchMixer({ monitor: m.monitor === 'cue' ? 'master' : 'cue' })}>
              {m.monitor === 'cue' ? 'Hearing cue' : 'Hearing mix'}
            </Btn>
          )}
        </div>
        <div className="st-knobs">
          <Knob label="Master" name="Master" size={22} value={m.master} min={0} max={1} reset={0.85} color={BLUE} format={vol} hint="Volume of the speakers. Recordings are not affected." onChange={(master) => A.patchMixer({ master })} />
          <MasterBar />
        </div>
        <Clock />
        {tools}
      </div>
    </header>
  )
}

// ---- effects -----------------------------------------------------------------------------------

function FxRack({ d }: { d: DeckId }) {
  const r = useStore((s) => s.racks[d])
  const n = letter(d)
  const to = (k: 0 | 1 | 2) => A.setRack(d, { to: r.to.map((v, i) => (i === k ? !v : v)) as typeof r.to })
  return (
    <section className="st-fx" aria-label={`Effects ${n}`}>
      <b className="st-fx-n"><small>FX</small>{n}</b>
      {r.slots.map((s, i) => {
        const beats = slotBeats(s)
        const text = beats === null ? pct(s.p) : fmtDiv(beats)
        return (
          <div className="st-slot" key={i}>
            <select aria-label={`Effect ${i + 1}, rack ${n}`} title={FX[s.id].hint} value={s.id} onChange={(e) => A.setSlot(d, i, { id: e.target.value as FxId })}>
              {FX_IDS.map((id) => <option key={id} value={id} disabled={id !== s.id && r.slots.some((x) => x.id === id)}>{FX[id].name}</option>)}
            </select>
            <Knob label={text} name={`${FX[s.id].name} amount, rack ${n}`} size={26} value={s.p} min={0} max={1} reset={0.5} color={BLUE} hint={beats === null ? 'How much of the effect' : 'Length of the effect, in beats'} onChange={(p) => A.setSlot(d, i, { p })} />
            <Btn className="cap tiny" lit={r.on && s.on} label={`${FX[s.id].name} on, rack ${n}`} hint={`${FX[s.id].name} on or off`} onDown={() => A.toggleSlot(d, i)}>ON</Btn>
          </div>
        )
      })}
      <div className="st-slot">
        <span className="st-cap">DRY/WET</span>
        <Knob label={pct(r.depth)} name={`Dry/wet, rack ${n}`} size={26} value={r.depth} min={0} max={1} reset={0.5} color={BLUE} hint="From the clean song (left) to only the effect (right). DEPTH on the board." onChange={(depth) => A.setRack(d, { depth })} />
      </div>
      <div className="st-slot">
        <span className="st-cap">MACRO FX</span>
        <Knob label={pct(r.beat)} name={`Macro, rack ${n}`} size={26} value={r.beat} min={0} max={1} reset={0.5} color={BLUE} hint="Turns all three effect knobs together. BEAT on the board." onChange={(v) => A.setMacro(d, v)} />
        <Btn className="cap tiny" lit={r.on} label={`Rack ${n} on`} hint="The whole rack on or off. FX ON on the board." onDown={() => A.toggleRack(d)}>ON</Btn>
      </div>
      <div className="st-to" role="group" aria-label={`Rack ${n} is heard on`}>
        <span className="st-cap">DECK</span>
        <div>
          <Btn lit={r.to[0]} label={`Rack ${n} on deck 1`} hint="Use these effects on deck 1" onDown={() => to(0)}>1</Btn>
          <Btn lit={r.to[1]} label={`Rack ${n} on deck 2`} hint="Use these effects on deck 2" onDown={() => to(1)}>2</Btn>
          <Btn lit={r.to[2]} label={`Rack ${n} on the whole mix`} hint="Use these effects on the whole mix" onDown={() => to(2)}>M</Btn>
        </div>
      </div>
    </section>
  )
}

// ---- waveforms ---------------------------------------------------------------------------------

function Waves({ decks, up }: { decks: DeckId[]; up?: boolean }) {
  const h = useStore((s) => s.look.waves)
  const win = useWin()
  const box = useRef<HTMLDivElement>(null)
  const from = useRef<{ y: number; h: number } | null>(null)
  return (
    <div className={`waves st-waves ${up ? 'up' : ''}`} ref={box} style={!up && h ? { height: h } : undefined}>
      <div className="st-lanes">{decks.map((d) => <ScrollWave key={d} d={d} up={up} />)}</div>
      <div className="st-zoom">
        <Btn className="icon" label="Zoom waveforms in" hint="Zoom in" onDown={() => A.setZoom(get().zoom * 1.3)}><Icon d={ICONS.plus} size={13} /></Btn>
        <Btn className="icon" label="Reset zoom" hint="Normal zoom" onDown={() => A.setZoom(150)}><Icon d="M19 12a7 7 0 1 1-2.5-5.400M17 3v4h-4" size={13} /></Btn>
        <Btn className="icon" label="Zoom waveforms out" hint="Zoom out" onDown={() => A.setZoom(get().zoom / 1.3)}><Icon d={ICONS.minus} size={13} /></Btn>
      </div>
      {!up && (
        <div
          className="splitter" role="separator" aria-orientation="horizontal" aria-label="Resize waveforms" title="Drag to resize the waveforms. Double-click to reset."
          onDoubleClick={() => patchLook({ waves: 0 })}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            from.current = { y: e.clientY, h: box.current!.getBoundingClientRect().height }
          }}
          onPointerMove={(e) => from.current && patchLook({ waves: Math.round(Math.max(70, Math.min(win.innerHeight - 500, from.current.h + e.clientY - from.current.y))) })}
          onPointerUp={() => (from.current = null)}
        />
      )}
    </div>
  )
}

// ---- deck --------------------------------------------------------------------------------------

/** Which deck the other one follows. The engine moves it by itself when a deck stops, so it is read live. */
function useLeader(): DeckId {
  const [l, setL] = useState<DeckId>(0)
  useFrame(() => engine && engine.leader !== l && setL(engine.leader))
  return l
}

/** Two rows of four lights: the leading deck's beat above, this deck's below. In time, they light together. */
function BeatLights({ d }: { d: DeckId }) {
  const el = useRef<HTMLDivElement>(null)
  const last = useRef('')
  useFrame(() => {
    if (!engine || !el.current) return
    const at = (k: DeckId) => {
      const g = get().decks[k].track?.grid
      return g ? (((Math.floor(((engine.position(k) - g.anchor) * g.bpm) / 60 + 0.02) % 4) + 4) % 4) : -1
    }
    const sig = `${at(engine.leader)}|${at(d)}`
    if (sig === last.current) return
    last.current = sig
    const [a, b] = sig.split('|').map(Number)
    ;[...el.current.children].forEach((c, i) => c.classList.toggle('on', i < 4 ? i === a : i - 4 === b))
  })
  return <div className="sd-lights" ref={el} title="Top: the leading deck's beat. Bottom: this deck's. When they light up together, you are in time." aria-hidden>{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</div>
}

function Head({ d }: { d: DeckId }) {
  const k = useStore((s) => s.decks[d])
  const style = useStore((s) => s.settings.keyStyle)
  const remain = useStore((s) => s.look.remain)
  const leader = useLeader()
  const t = k.track
  const n = letter(d)
  const key = A.keyNow(t?.key, k.keyShift)
  return (
    <header className="sd-head">
      <label className="sd-num" title="What this deck shows">
        <b>{n}</b>
        <Icon d="M7 9h10l-5 7z" size={11} fill />
        <select aria-label={`Deck ${n} menu`} value={k.gridEdit ? 'grid' : 'track'} onChange={(e) => {
          if (e.target.value === 'eject') A.eject(d)
          else A.patchDeck(d, { gridEdit: e.target.value === 'grid' })
        }}>
          <option value="track">Track player</option>
          <option value="grid">Beat grid</option>
          <option value="eject" disabled={!t}>Eject track</option>
        </select>
      </label>
      <div className="sd-title">
        <strong>{k.loading ? `Loading ${k.loading}` : (t?.title ?? 'Empty deck')}</strong>
        <span>{t ? t.artist || 'Unknown artist' : 'Drag a song here, or press LOAD on the board'}</span>
      </div>
      {t && (
        <>
          <button className="sd-time num" aria-label={`Time ${remain ? 'remaining' : 'played'}, deck ${n}`} title="Click to switch between time left and time played" onClick={() => patchLook({ remain: !remain })}>
            <span>{t.bpm ? t.bpm.toFixed(1) : '--'}</span>
            <small>{remain ? 'Remaining' : 'Played'}</small>
            <Live className="big" read={() => {
              const p = engine ? engine.position(d) : 0
              return clock(get().look.remain ? (get().decks[d].track?.duration ?? 0) - p : p).padStart(5, '0')
            }} />
          </button>
          <Cover t={t} />
          <div className="sd-key" title={key === null ? 'Key not detected' : `Key: ${keyName(key)}, ${openKey(key)} or ${camelot(key)}. The same number, or one either side, mixes well.`}>
            <b style={key === null ? undefined : { color: keyColor(key) }}>{keyText(key, style) || '--'}</b>
            <span>
              <Btn className="icon" label={`Key down, deck ${n}`} hint="Lower the song by one semitone without changing its speed" onDown={() => A.shiftKey(d, -1)}><Icon d="M16 6v12L8 12z" size={11} fill /></Btn>
              <Btn className="icon num" label={`Key shift ${k.keyShift}, deck ${n}`} hint="Semitones up or down. Click for the original key." onDown={() => A.shiftKey(d, 0)}>{k.keyShift > 0 ? '+' : ''}{k.keyShift}</Btn>
              <Btn className="icon" label={`Key up, deck ${n}`} hint="Raise the song by one semitone without changing its speed" onDown={() => A.shiftKey(d, 1)}><Icon d="M8 6v12l8-6z" size={11} fill /></Btn>
            </span>
          </div>
        </>
      )}
      <div className="sd-sync">
        <Btn className="cap" lit={!!t && leader === d} color="#ff9d1e" label={`Master, deck ${n}`} hint="This deck leads: the other one matches its speed" onDown={() => A.makeLead(d)}>MASTER</Btn>
        <Btn className="cap" lit={k.synced} label={`Sync, deck ${n}`} hint="Match the other deck's speed and line up the beats" onDown={() => A.toggleSync(d)}>SYNC</Btn>
        <BeatLights d={d} />
      </div>
    </header>
  )
}

/** DJUCED-style jog: a ring whose gap goes round once per turn of the wheel, with the tempo inside. */
function Ring({ d }: { d: DeckId }) {
  const { canvas, size } = useCanvas()
  const { touch, handlers } = useJog(d, canvas, 0.66)
  const k = useStore((s) => s.decks[d])
  const drawn = useRef('')
  const n = letter(d)
  useFrame(() => {
    const c = canvas.current
    const { w, rev } = size.current
    if (!c || !w || !engine) return
    const s = get().decks[d]
    const busy = s.loading ? 'load' : s.track && !s.wave ? 'read' : ''
    const pos = engine.position(d)
    const sig = `${pos.toFixed(3)}|${rev}|${!!s.track}|${busy}|${touch.current?.mode ?? ''}`
    if (sig === drawn.current) return
    drawn.current = sig
    const g = c.getContext('2d')!
    const R = w / 2
    const ring = (from: number, to: number, color: string) => {
      g.strokeStyle = color
      g.beginPath()
      g.arc(R, R, R * 0.83, from, to)
      g.stroke()
    }
    g.clearRect(0, 0, w, w)
    g.fillStyle = '#000'
    g.beginPath()
    g.arc(R, R, R * 0.985, 0, Math.PI * 2)
    g.fill()
    g.lineWidth = R * 0.17
    ring(0, Math.PI * 2, busy === 'load' ? '#7d1f24' : '#0d2a3d')
    if (busy === 'load' || !s.track) return
    const a = ((pos / 1.8) % 1) * Math.PI * 2 - Math.PI / 2
    ring(a + 0.36, a + Math.PI * 2 - 0.36, busy ? '#1d6594' : touch.current?.mode === 'scratch' ? '#8bd3ff' : BLUE)
  })
  const bpm = k.track?.bpm ? k.track.bpm * k.tempo : null
  const [whole, rest] = bpm ? bpm.toFixed(1).split('.') : ['--', '']
  const p = (k.tempo - 1) * 100
  return (
    <div className="sd-ring">
      <canvas ref={canvas} aria-label={`Jog wheel, deck ${n}`} title="Turn the middle to scratch, or the ring to push the beat forward or back" {...handlers} />
      <div className="sd-bpm num"><b>{whole}{rest && <small>.{rest}</small>}</b><span>{p > 0 ? '+' : ''}{p.toFixed(1)}%</span></div>
      <Btn className="icon back" label={`Nudge back, deck ${n}`} hint="Hold to slow down a little, until the beats line up" onDown={() => A.bend(d, -0.04)} onUp={() => A.bend(d, 0)}><Icon d="M16 6v12L8 12z" size={13} fill /></Btn>
      <Btn className="icon fwd" label={`Nudge forward, deck ${n}`} hint="Hold to speed up a little, until the beats line up" onDown={() => A.bend(d, 0.04)} onUp={() => A.bend(d, 0)}><Icon d="M8 6v12l8-6z" size={13} fill /></Btn>
    </div>
  )
}

function Dj({ d, slim }: { d: DeckId; slim?: boolean }) {
  const k = useStore((s) => s.decks[d])
  const n = letter(d)
  const off = !k.track
  const prepare = useStore((s) => s.look.mode === 'prepare')
  return (
    <DropDeck d={d} className={`sd ${slim ? 'slim' : ''}`}>
      <Head d={d} />
      <Overview d={d} />
      {!slim && (
        <div className="sd-body">
          <div className="padzone">{k.gridEdit && !prepare ? <GridPanel d={d} /> : <Pads d={d} flat />}</div>
          <div className="sd-col">
            <Btn className="num wide" lit={k.loopOn} disabled={off} label={`Loop ${fmtDiv(k.loopBeats)} beats`} hint="Loop this many beats from here. Press again to leave the loop." onDown={() => A.toggleLoop(d)}>{fmtDiv(k.loopBeats)}</Btn>
            <Btn className="icon" disabled={off} label="Halve loop" hint="Half as long" onDown={() => A.resizeLoop(d, 0.5)}><Icon d="M16 6v12L8 12z" size={12} fill /></Btn>
            <Btn className="icon" disabled={off} label="Double loop" hint="Twice as long" onDown={() => A.resizeLoop(d, 2)}><Icon d="M8 6v12l8-6z" size={12} fill /></Btn>
            <Btn className="cap" lit={k.loopIn !== null} disabled={off} label="Loop in" hint="Mark where a loop starts" onDown={() => A.loopIn(d)}>IN</Btn>
            <Btn className="cap" disabled={off || k.loopIn === null} label="Loop out" hint="Mark where it ends and start looping" onDown={() => A.loopOut(d)}>OUT</Btn>
            <Btn className="cap wide" disabled={off || k.loopEnd <= k.loopStart} label={k.loopOn ? 'Exit' : 'Reloop'} hint="Leave the loop, or go back into the last one" onDown={() => A.reloop(d)}>{k.loopOn ? 'EXIT' : 'RELOOP'}</Btn>
            <Btn className="cap wide sd-cue" lit={!off && !k.playing} color="#ff9d1e" label={`Cue, deck ${n}`} hint="Paused: sets the cue point here. Playing: goes back to it and stops. Hold on the cue point to listen." onDown={() => A.cueDown(d)} onUp={() => A.cueUp(d)}>CUE</Btn>
            <Btn className="wide sd-play" lit={k.playing} color="#35d46a" label={`${k.playing ? 'Pause' : 'Play'}, deck ${n}`} hint="Play or pause" onDown={() => A.togglePlay(d)}><Icon d={k.playing ? ICONS.pause : ICONS.play} size={15} fill /></Btn>
          </div>
          <Ring d={d} />
          <div className="sd-opts">
            <Btn lit={k.keylock} label="Key lock" hint="Key lock: change the speed without changing the notes" onDown={() => A.toggleOpt(d, 'keylock')}><Icon d="M9 18a2.5 2.5 0 1 1-2-2.400V5l10-2v11.500a2.5 2.5 0 1 1-2-2.400V7L9 8.300z" size={13} fill /></Btn>
            <Btn className="cap" lit={k.slip} label="Slip" hint="Slip: the song keeps moving silently underneath while you scratch or loop" onDown={() => A.toggleOpt(d, 'slip')}>SLIP</Btn>
            <Btn className="cap" lit={k.quantize} label="Quantize" hint="Quantize: cues, loops and jumps land on the beat" onDown={() => A.toggleOpt(d, 'quantize')}>Q</Btn>
          </div>
          <div className="sd-tempo">
            <Btn className="num" label={`Tempo range ${Math.round(k.range * 100)}%`} hint="How far the tempo fader reaches" onDown={() => A.setRange(d, A.RANGES[(A.RANGES.indexOf(k.range) + 1) % A.RANGES.length])}>{Math.round(k.range * 100)}%</Btn>
            <Fader value={(k.tempo - 1) / k.range} min={-1} max={1} reset={0} detent={0} invert name={`Tempo, deck ${n}`} color={k.synced ? BLUE : '#fff'} format={(v) => (v * k.range * 100).toFixed(1) + '%'} onChange={(v) => A.setTempo(d, 1 + v * k.range)} hint="Up is slower, down is faster. Double-click for the original speed." />
          </div>
        </div>
      )}
    </DropDeck>
  )
}

// ---- mixer -------------------------------------------------------------------------------------

function ChannelKnobs({ d }: { d: DeckId }) {
  const m = useStore((s) => s.mixer)
  const L = `channel ${letter(d)}`
  const filter = (k: number) => {
    if (Math.abs(k) < 0.02) return 'Off'
    const f = filterFreqs(k, 22050)
    return k < 0 ? 'Below ' + fmtHz(f.lp) : 'Above ' + fmtHz(f.hp)
  }
  return (
    <div className="sm-knobs">
      <b>{letter(d)}</b>
      <Knob label="GAIN" name={`Gain, ${L}`} value={m.trim[d]} color={BLUE} format={(v) => fmtDb(trimDb(v))} hint="Level going into the mixer. Aim for green with a little yellow." onChange={(v) => A.setTrim(d, v)} />
      {(['High', 'Mid', 'Low'] as const).map((t, i) => {
        const v = m.eq[d][2 - i]
        return (
          <div className="sm-eq" key={t}>
            <Knob label={t.toUpperCase()} name={`${t} EQ, ${L}`} value={v} color={BLUE} format={eqLabel} hint={`${t} sounds. Fully left removes them. Double-click to reset.`} onChange={(x) => A.setEq(d, 2 - i, x)} />
            <Btn bare className="sm-kill" lit={v <= -0.99} label={`Cut ${t.toLowerCase()}, ${L}`} hint={`Take the ${t.toLowerCase()} sounds out, or put them back`} onDown={() => A.setEq(d, 2 - i, v <= -0.99 ? 0 : -1)}><i /></Btn>
          </div>
        )
      })}
      <Knob label="FILTER" name={`Filter, ${L}`} value={m.filter[d]} color={BLUE} format={filter} hint="Left takes away the highs, right takes away the lows, the middle is off" onChange={(v) => A.setFilter(d, v)} />
    </div>
  )
}
function ChannelFader({ d }: { d: DeckId }) {
  const m = useStore((s) => s.mixer)
  const L = `channel ${letter(d)}`
  return (
    <div className="sm-ch" data-deck={d}>
      <Btn className="cap" lit={m.cue[d]} label={`Headphone cue, ${L}`} hint="Hear this deck in the headphones" onDown={() => A.togglePfl(d)}>CUE</Btn>
      <div>
        <Meter read={() => engine.levels.ch[d]} />
        <Fader value={m.fader[d]} name={`Volume, ${L}`} color="#fff" format={pct} onChange={(v) => A.setFader(d, v)} hint="Volume of this deck" />
      </div>
    </div>
  )
}
function StudioMixer() {
  const m = useStore((s) => s.mixer)
  return (
    <section className="sm" aria-label="Mixer">
      <div className="sm-top">
        <ChannelFader d={0} />
        <ChannelKnobs d={0} />
        <ChannelKnobs d={1} />
        <ChannelFader d={1} />
      </div>
      <div className="sm-xf">
        <b>1</b>
        <Fader axis="x" ticks={3} min={-1} max={1} reset={0} detent={0} value={m.xf} name="Crossfader" color="#fff" onChange={A.setXf} hint="Left is deck 1, right is deck 2. Double-click for the middle." format={(v) => (v === 0 ? 'Centre' : pct(Math.abs(v)) + ' deck ' + (v < 0 ? 1 : 2))} />
        <b>2</b>
        <Knob label="Curve" name="Crossfader curve" size={20} value={m.curve} min={0} max={1} reset={0.4} color={BLUE} format={(v) => (v < 0.25 ? 'Smooth' : v > 0.8 ? 'Scratch' : 'Medium')} hint="Left: long smooth blends. Right: sharp cuts for scratching." onChange={(curve) => A.patchMixer({ curve })} />
      </div>
    </section>
  )
}

// ---- samplers ----------------------------------------------------------------------------------

function Samplers() {
  return (
    <div className="st-samplers">
      {([0, 1] as const).map((d) => (
        <section key={d} aria-label={`Sampler ${d + 1}`}>
          <header>
            <b>{d + 1}</b> Sampler
            <Btn className="tiny" label={`Sample the song on deck ${d + 1} here`} hint={`Put the beats playing now, or the running loop, on a pad of deck ${d + 1}`} onDown={() => void A.grabPart(d)}>Sample deck {d + 1}</Btn>
          </header>
          <SampleBank bank={d} />
        </section>
      ))}
    </div>
  )
}

// ---- browser -----------------------------------------------------------------------------------

const SOURCES: { name: string; dock: Dock; icon: string; view?: 'all' | 'favorites' | 'recent' }[] = [
  { name: 'Playlists', dock: 'library', view: 'all', icon: 'M4 6h11M4 11h11M4 16h6M18 6v10a2 2 0 1 1-2-2h2' },
  { name: 'Favorites', dock: 'library', view: 'favorites', icon: 'M12 4l2.5 5.2 5.5.7-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.7z' },
  { name: 'History', dock: 'library', view: 'recent', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.500l3 2' },
  { name: 'Sampler', dock: 'sampler', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  { name: 'Recordings', dock: 'recordings', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z' },
  { name: 'Effects', dock: 'effects', icon: 'M5 4v16M12 4v16M19 4v16M3 9h4M10 15h4M17 8h4' },
]

function Browser() {
  const dock = useStore((s) => (s.dock === 'pads' ? 'library' : s.dock))
  const kind = useStore((s) => s.view.kind)
  const row = useStore((s) => s.look.row)
  const picked = useStore((s) => s.selected)
  const now = dock !== 'library' ? dock : kind === 'favorites' || kind === 'recent' ? kind : 'all'
  return (
    <section className="dock st-dock" aria-label="Browser">
      <nav className="st-src">
        <h3>Library</h3>
        <div role="tablist" aria-orientation="vertical">
          {SOURCES.map((s) => (
            <button key={s.name} role="tab" aria-selected={(s.view ?? s.dock) === now} onClick={() => {
              set({ dock: s.dock })
              if (s.view && s.view !== now) A.setView({ kind: s.view })
            }}>
              <Icon d={s.icon} size={13} />{s.name}
            </button>
          ))}
        </div>
      </nav>
      <div className="panel">
        {dock === 'effects' ? <EffectsPanel racks={false} /> : dock === 'sampler' ? <SamplerPanel /> : dock === 'recordings' ? <RecordingsPanel /> : <Library rowHeight={row} wide />}
      </div>
      <div className="st-rail">
        <Btn className="icon" lit={kind === 'match'} label="Suggest songs" hint="Songs that go well with the one playing: close in speed, keys that fit first" onDown={A.toggleAssist}><Icon d="M12 3l1.8 5.200L19 10l-5.2 1.800L12 17l-1.8-5.200L5 10l5.2-1.800zM18 16l.8 2.200L21 19l-2.2.8L18 22l-.8-2.200L15 19l2.2-.8z" size={14} fill /></Btn>
        <Btn className="icon" disabled={!picked.length} label="Song details" hint="See and change the selected song's details" onUp={() => set({ dialog: { kind: 'edit', ids: picked } })}><Icon d="M12 11v7M12 6.500h.01" size={14} /></Btn>
        <Btn className="icon" label="Bigger list" hint="Bigger rows" disabled={row >= 44} onDown={() => patchLook({ row: Math.min(44, row + 4) })}><Icon d={ICONS.plus} size={14} /></Btn>
        <Btn className="icon" label="Smaller list" hint="Smaller rows" disabled={row <= 22} onDown={() => patchLook({ row: Math.max(22, row - 4) })}><Icon d={ICONS.minus} size={14} /></Btn>
      </div>
    </section>
  )
}

function StatusBar() {
  const s = useStore()
  const list = useMemo(A.visibleTracks, [s.tracks, s.playlists, s.view, s.search, s.sort, s.sortDir])
  const left = s.tracks.filter((t) => t.analysis === 'pending' && t.source !== 'missing').length
  const total = list.reduce((n, t) => n + (t.duration || 0), 0)
  const h = Math.floor(total / 3600)
  return (
    <footer className="st-status">
      <span role="status">{s.importing ? `Adding ${s.importing.done} of ${s.importing.total}` : left ? `Analysing ${left} ${left === 1 ? 'song' : 'songs'}` : 'Ready'}</span>
      <span className="num">{list.length} {list.length === 1 ? 'song' : 'songs'}, {h ? `${h} h ${Math.round((total % 3600) / 60)} min` : clock(total)}</span>
    </footer>
  )
}

// ---- the window --------------------------------------------------------------------------------

export function Studio() {
  const look = useStore((s) => s.look)
  const focus = useStore((s) => s.focus)
  const mode = look.mode
  useEffect(() => {
    set({ wide: true })
    return () => set({ wide: false })
  }, [])
  const slim = mode === 'browser'
  const mixer = look.mixer && !slim && mode !== 'prepare'
  return (
    <>
      {look.fx && mode !== 'prepare' && !slim && <div className="st-fxbar"><FxRack d={0} /><FxRack d={1} /></div>}
      {mode === 'prepare' ? <Waves decks={[focus]} /> : mode !== 'vertical' && !slim && <Waves decks={[0, 1]} />}
      {mode === 'prepare' ? (
        <main className="decks st-decks prepare">
          <Dj d={focus} />
          <section className="st-grid" aria-label="Beat grid">
            <header>
              <h3>Beat grid</h3>
              {([0, 1] as const).map((d) => <Btn key={d} className="cap" lit={focus === d} label={`Prepare deck ${d + 1}`} hint={`Work on the song in deck ${d + 1}`} onDown={() => A.focusDeck(d)}>DECK {d + 1}</Btn>)}
            </header>
            <GridPanel d={focus} />
          </section>
        </main>
      ) : (
        <main className={`decks st-decks ${mixer ? 'with-mixer' : ''} ${mode === 'vertical' ? 'vertical' : ''} ${slim ? 'slim' : ''}`}>
          <Dj d={0} slim={slim} />
          {mode === 'vertical' && <Waves decks={[0, 1]} up />}
          {mixer && <StudioMixer />}
          <Dj d={1} slim={slim} />
        </main>
      )}
      {mode === 'samplers' && <Samplers />}
      <Browser />
      <StatusBar />
    </>
  )
}
