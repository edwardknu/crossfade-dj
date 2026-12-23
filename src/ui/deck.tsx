import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { camelot, keyName, openKey } from '../analysis/key'
import type { DeckId } from '../engine/dsp/deckbank'
import { fmtDiv } from '../engine/dsp/fxdefs'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { analyzeTrack, importFiles } from '../state/library'
import { get, useStore, type Settings } from '../state/store'
import { Btn, Fader, Icon, ICONS } from './controls'
import { filesFrom } from './files'
import { Jog } from './jog'
import { Pads } from './pads'
import { useFrame } from './raf'
import { DECK_COLOR, Overview } from './wave'

export const clock = (t: number, tenths = false) => {
  const s = Math.max(0, t)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${m}:${tenths ? (Math.floor(r * 10) / 10).toFixed(1).padStart(4, '0') : String(Math.floor(r)).padStart(2, '0')}`
}
export const keyText = (k: number | null, style: Settings['keyStyle']) => (k === null ? '' : style === 'open' ? openKey(k) : style === 'camelot' ? camelot(k) : keyName(k))
export const letter = (d: DeckId) => (d ? '2' : '1')

/** Text that follows the playhead without re-rendering React. */
export function Live({ read, className }: { read: () => string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null)
  const last = useRef('')
  useFrame(() => {
    const t = read()
    if (t !== last.current && el.current) el.current.textContent = last.current = t
  })
  return <span ref={el} className={className} />
}

export function DropDeck({ d, children, className, name }: { d: DeckId; children: ReactNode; className: string; name?: string }) {
  const [over, setOver] = useState(false)
  const drop = async (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setOver(false)
    const id = e.dataTransfer.getData('text/x-track')
    if (id) return void A.loadTrack(d, id)
    const items = await filesFrom(e.dataTransfer)
    if (!items.length) return
    const added = await importFiles(items.slice(0, 1))
    const f = items[0].file
    const t = added[0] ?? get().tracks.find((x) => x.fileName === f.name && x.size === f.size)
    if (t) void A.loadTrack(d, t.id)
  }
  return (
    <section
      className={`${className} ${over ? 'drop' : ''}`}
      aria-label={name ?? `Deck ${letter(d)}`}
      data-deck={d}
      onPointerDown={() => A.focusDeck(d)}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => void drop(e)}
    >
      {children}
    </section>
  )
}

export function DeckHead({ d }: { d: DeckId }) {
  const k = useStore((s) => s.decks[d])
  const style = useStore((s) => s.settings.keyStyle)
  const t = k.track
  const pct = (k.tempo - 1) * 100
  return (
    <header className="dk-head">
      <b className="dk-badge">{letter(d)}</b>
      <div className="dk-title">
        <strong>{k.loading ? `Loading ${k.loading}` : (t?.title ?? 'Empty deck')}</strong>
        <span>{t ? t.artist || 'Unknown artist' : 'Load a track from the library'}</span>
      </div>
      {t && (
        <>
          <div className="dk-time">
            <Live className="big" read={() => clock(engine ? engine.position(d) : 0, true)} />
            <Live read={() => '-' + clock((get().decks[d].track?.duration ?? 0) - (engine ? engine.position(d) : 0), true)} />
          </div>
          <div className="dk-key" title={t.key === null ? 'Key not detected' : `Key: ${keyName(t.key)} (${camelot(t.key)}). Neighbouring numbers mix well together.`}>
            {keyText(t.key, style) || '--'}
          </div>
          <div className="dk-bpm">
            <span className="big">{t.bpm ? (t.bpm * k.tempo).toFixed(1) : '--'}</span>
            <span>
              {pct >= 0 ? '+' : ''}
              {pct.toFixed(1)}%
            </span>
          </div>
          <Btn className="icon" label={`Eject deck ${letter(d)}`} hint="Eject track" onDown={() => A.eject(d)}>
            <Icon d={ICONS.eject} fill />
          </Btn>
        </>
      )}
    </header>
  )
}

export function TempoStrip({ d }: { d: DeckId }) {
  const { tempo, range, synced, keylock } = useStore((s) => s.decks[d])
  const next = () => A.setRange(d, A.RANGES[(A.RANGES.indexOf(range) + 1) % A.RANGES.length])
  return (
    <div className="tempo">
      <Btn className="tiny" hint="Fader range: how far the tempo can move" label={`Tempo range ${range * 100}%`} onDown={next}>
        ±{Math.round(range * 100)}
      </Btn>
      <span className="tempo-end">−</span>
      <Fader
        value={(tempo - 1) / range} min={-1} max={1} reset={0} detent={0} invert name={`Tempo, deck ${letter(d)}`} color={synced ? '#4fb35a' : DECK_COLOR[d]}
        format={(v) => (v * range * 100).toFixed(1) + '%'} onChange={(v) => A.setTempo(d, 1 + v * range)} hint="Tempo. Down is faster, as on club players. Double-tap to reset."
      />
      <span className="tempo-end">+</span>
      <Btn className="tiny" lit={keylock} hint="Key lock: change tempo without changing pitch" label="Key lock" onDown={() => A.toggleOpt(d, 'keylock')}>
        Key
      </Btn>
    </div>
  )
}

export function Transport({ d }: { d: DeckId }) {
  const playing = useStore((s) => s.decks[d].playing)
  const synced = useStore((s) => s.decks[d].synced)
  const col = DECK_COLOR[d]
  return (
    <div className="transport">
      <Btn className="cue" color="#f2a23a" lit={!playing} label={`Cue, deck ${letter(d)}`} hint="Cue. Paused: sets the cue point here. Playing: returns to it. Hold on the cue point to listen." onDown={() => A.cueDown(d)} onUp={() => A.cueUp(d)}>
        CUE
      </Btn>
      <Btn className="play" color="#4fb35a" lit={playing} label={`${playing ? 'Pause' : 'Play'}, deck ${letter(d)}`} hint="Play or pause" onDown={() => A.togglePlay(d)}>
        <Icon d={playing ? ICONS.pause : ICONS.play} size={22} fill />
      </Btn>
      <Btn className="stop" label={`Stop, deck ${letter(d)}`} hint="Stop and go back to the start of the track" onDown={() => A.stop(d)}>
        <Icon d={ICONS.stop} size={16} fill />
      </Btn>
      <Btn className="sync" color={col} lit={synced} label={`Sync, deck ${letter(d)}`} hint="Match tempo and line up the beats with the other deck" onDown={() => A.toggleSync(d)}>
        SYNC
      </Btn>
      <PhaseMeter d={d} />
    </div>
  )
}

/** Shows how far apart the two decks' beats are: centred means in time. */
function PhaseMeter({ d }: { d: DeckId }) {
  const el = useRef<HTMLDivElement>(null)
  useFrame(() => {
    if (!el.current || !engine) return
    const ms = engine.status[d].phaseMs
    const on = !Number.isNaN(ms)
    el.current.style.opacity = on ? '1' : '.25'
    el.current.style.setProperty('--off', String(on ? Math.max(-1, Math.min(1, -ms / 60)) : 0))
    el.current.classList.toggle('good', on && Math.abs(ms) < 6)
  })
  return (
    <div className="phase" title="Beat alignment while synced. In the middle and green means the beats line up." aria-hidden>
      <div ref={el}>
        <i />
      </div>
    </div>
  )
}

export function LoopBox({ d }: { d: DeckId }) {
  const { loopOn, loopBeats, loopIn, loopStart, loopEnd, jumpBeats, track } = useStore((s) => s.decks[d])
  const off = !track
  return (
    <div className="loopbox">
      <div className="row">
        <Btn hint="Halve the loop" label="Halve loop" disabled={off} onDown={() => A.resizeLoop(d, 0.5)}>
          <Icon d={ICONS.left} />
        </Btn>
        <Btn className="wide num" lit={loopOn} color="#4fb35a" disabled={off} hint="Loop this many beats from here. Press again to leave the loop." label={`Loop ${fmtDiv(loopBeats)} beats`} onDown={() => A.toggleLoop(d)}>
          <small>Loop</small> {fmtDiv(loopBeats)}
        </Btn>
        <Btn hint="Double the loop" label="Double loop" disabled={off} onDown={() => A.resizeLoop(d, 2)}>
          <Icon d={ICONS.right} />
        </Btn>
      </div>
      <div className="row">
        <Btn hint="Mark where a loop starts" lit={loopIn !== null} color="#4fb35a" disabled={off} onDown={() => A.loopIn(d)}>
          In
        </Btn>
        <Btn hint="Mark where the loop ends and start looping" disabled={off || loopIn === null} onDown={() => A.loopOut(d)}>
          Out
        </Btn>
        <Btn hint="Leave the loop, or go back into the last one" disabled={off || loopEnd <= loopStart} onDown={() => A.reloop(d)}>
          {loopOn ? 'Exit' : 'Reloop'}
        </Btn>
      </div>
      <div className="row">
        <Btn hint={`Jump back ${fmtDiv(jumpBeats)} beats`} label="Beat jump back" disabled={off} onDown={() => A.beatJump(d, -1)}>
          <Icon d="M18 6l-6 6 6 6M11 6l-6 6 6 6" />
        </Btn>
        <Btn className="wide num" hint="Beat jump size. Tap for longer, right-click for shorter." label={`Beat jump size ${fmtDiv(jumpBeats)}`} onDown={() => (jumpBeats >= 64 ? A.patchDeck(d, { jumpBeats: 0.5 }) : A.setJumpBeats(d, 1))} onAlt={() => A.setJumpBeats(d, -1)}>
          <small>Jump</small> {fmtDiv(jumpBeats)}
        </Btn>
        <Btn hint={`Jump forward ${fmtDiv(jumpBeats)} beats`} label="Beat jump forward" disabled={off} onDown={() => A.beatJump(d, 1)}>
          <Icon d="M6 6l6 6-6 6M13 6l6 6-6 6" />
        </Btn>
      </div>
    </div>
  )
}

export function Modes({ d }: { d: DeckId }) {
  const { quantize, slip, gridEdit } = useStore((s) => s.decks[d])
  return (
    <div className="modes">
      <Btn lit={quantize} color="#e5484d" hint="Quantize: cues, loops and jumps snap to the beat" onDown={() => A.toggleOpt(d, 'quantize')}>
        Quantize
      </Btn>
      <Btn lit={slip} color="#e5484d" hint="Slip: the track keeps moving silently underneath while you scratch" onDown={() => A.toggleOpt(d, 'slip')}>
        Slip
      </Btn>
      <Btn lit={gridEdit} hint="Adjust the beatgrid and tempo" onDown={() => A.patchDeck(d, { gridEdit: !gridEdit })}>
        Grid
      </Btn>
    </div>
  )
}

export function Nudge({ d }: { d: DeckId }) {
  return (
    <div className="nudge">
      <Btn hint="Hold to slow down slightly and slide the beat back" label="Nudge back" onDown={() => A.bend(d, -0.04)} onUp={() => A.bend(d, 0)}>
        <Icon d={ICONS.minus} />
      </Btn>
      <span>Nudge</span>
      <Btn hint="Hold to speed up slightly and slide the beat forward" label="Nudge forward" onDown={() => A.bend(d, 0.04)} onUp={() => A.bend(d, 0)}>
        <Icon d={ICONS.plus} />
      </Btn>
    </div>
  )
}

export function GridPanel({ d }: { d: DeckId }) {
  const track = useStore((s) => s.decks[d].track)
  const [text, setText] = useState('')
  const bpm = track?.bpm ?? null
  useEffect(() => setText(bpm ? String(bpm) : ''), [bpm, track?.id])
  if (!track) return <p className="pad-note">Load a track to adjust its beatgrid.</p>
  const g = track.grid
  const commit = () => {
    const v = parseFloat(text.replace(',', '.'))
    if (v >= 30 && v <= 300) A.setBpm(d, v)
    else setText(bpm ? String(bpm) : '')
  }
  return (
    <div className="gridpanel">
      <div className="row">
        <label>
          BPM
          <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        </label>
        <Btn disabled={!g} hint="Halve the tempo, if it was detected at double speed" onDown={() => g && A.setBpm(d, g.bpm / 2)}>÷2</Btn>
        <Btn disabled={!g} hint="Double the tempo, if it was detected at half speed" onDown={() => g && A.setBpm(d, g.bpm * 2)}>×2</Btn>
        <Btn hint="Tap at least four times in time with the music" onDown={() => A.tapTempo(d)}>Tap</Btn>
      </div>
      <div className="row">
        <Btn disabled={!g} label="Move grid 10 milliseconds earlier" onDown={() => A.shiftGrid(d, -10)}>−10 ms</Btn>
        <Btn disabled={!g} label="Move grid 1 millisecond earlier" onDown={() => A.shiftGrid(d, -1)}>−1</Btn>
        <Btn disabled={!g} label="Move grid 1 millisecond later" onDown={() => A.shiftGrid(d, 1)}>+1</Btn>
        <Btn disabled={!g} label="Move grid 10 milliseconds later" onDown={() => A.shiftGrid(d, 10)}>+10 ms</Btn>
      </div>
      <div className="row">
        <Btn hint="Put the first beat of a bar exactly at the playhead" onDown={() => A.gridHere(d)}>Bar starts here</Btn>
        <Btn disabled={!g} hint="Move the bar line one beat later" onDown={() => g && A.setGrid(d, { ...g, anchor: g.anchor + 60 / g.bpm })}>Bar +1 beat</Btn>
        <Btn hint="Run automatic detection again" onDown={() => void analyzeTrack(track.id).then(() => {
          const t = get().decks[d].track
          if (t?.id === track.id) engine.send({ t: 'grid', d, grid: t.grid })
        })}>Detect again</Btn>
      </div>
      {track.gridConfidence < 0.25 && <p className="pad-note">The beat in this track was hard to follow. Check the grid lines sit on the kicks.</p>}
    </div>
  )
}

export function PadArea({ d }: { d: DeckId }) {
  const grid = useStore((s) => s.decks[d].gridEdit)
  return grid ? <GridPanel d={d} /> : <Pads d={d} />
}

/** Full deck for wide screens. */
export function DeckFull({ d }: { d: DeckId }) {
  return (
    <DropDeck d={d} className="deck">
      <DeckHead d={d} />
      <Overview d={d} />
      <div className="dk-mid">
        <TempoStrip d={d} />
        <Jog d={d} />
        <div className="dk-side">
          <LoopBox d={d} />
          <Modes d={d} />
          <Nudge d={d} />
        </div>
      </div>
      <div className="dk-low">
        <Transport d={d} />
        <div className="padzone">
          <PadArea d={d} />
        </div>
      </div>
    </DropDeck>
  )
}

/** Tablet deck: same controls, pads live in the bottom panel instead. */
export function DeckTablet({ d }: { d: DeckId }) {
  return (
    <DropDeck d={d} className="deck deck-tab">
      <DeckHead d={d} />
      <Overview d={d} />
      <div className="dk-mid">
        <TempoStrip d={d} />
        <div className="dk-stack">
          <Jog d={d} />
          <Transport d={d} />
        </div>
        <div className="dk-side">
          <LoopBox d={d} />
          <Modes d={d} />
          <Nudge d={d} />
        </div>
      </div>
    </DropDeck>
  )
}

