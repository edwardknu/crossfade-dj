import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { DeckId } from '../engine/dsp/deckbank'
import { FX, fmtDiv, fmtHz } from '../engine/dsp/fxdefs'
import { rackBeats } from '../engine/dsp/rack'
import { eqLabel, faderGain, filterFreqs, fmtDb, trimDb } from '../engine/mixer'
import { isPhone, linkState } from '../link/client'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { get, PAD_MODES, useStore } from '../state/store'
import { Board, guideFor, MODE_KEYS } from '../ui/board'
import { Btn, Fader, Icon, ICONS, useDrag } from '../ui/controls'
import { clock, keyText, Live } from '../ui/deck'
import { Jog } from '../ui/jog'
import { Meter } from '../ui/mixer'
import { usePadFace } from '../ui/pads'
import { useFullscreen } from '../ui/fullscreen'
import { useFrame } from '../ui/raf'
import { shiftDown, shiftSpent, shiftUp } from '../ui/shift'
import { Overview, ScrollWave } from '../ui/wave'

/**
 * The touch page. An iPad starts on the whole board. A phone shows one part at a time, with the same functions as
 * on the board, SHIFT included: deck 1, the mixer in the middle, or deck 2.
 */
const pct = (v: number) => Math.round(v * 100) + '%'
const volume = (v: number) => (v <= 0 ? 'Off' : fmtDb(20 * Math.log10(faderGain(v))))
const filterText = (k: number) => {
  if (Math.abs(k) < 0.02) return 'Off'
  const f = filterFreqs(k, 22050)
  return k < 0 ? '< ' + fmtHz(f.lp) : '> ' + fmtHz(f.hp)
}

// ---- controls ----------------------------------------------------------------------------------

interface KeyProps {
  d?: DeckId
  label: string
  lit?: boolean
  flash?: boolean
  color?: string
  className?: string
  disabled?: boolean
  onDown: () => void
  onUp?: () => void
  onShift?: () => void
  children: ReactNode
}
/** A button that does something else while SHIFT is on, as on the board. */
function Key({ d = 0, label, lit, flash, color = '#ff3340', className = '', disabled, onDown, onUp, onShift, children }: KeyProps) {
  const plain = useRef(false)
  return (
    <Btn
      className={`rk ${flash ? 'flash' : ''} ${className}`} lit={lit} color={color} label={label} disabled={disabled}
      onDown={() => {
        const shift = !!onShift && get().shift[d]
        plain.current = !shift
        if (shift) onShift!()
        else onDown()
        if (get().shift[d]) shiftSpent(d)
      }}
      onUp={() => plain.current && onUp?.()}
    >
      {children}
    </Btn>
  )
}

const SWEEP = 135
const point = (a: number) => `${50 + 42 * Math.sin((a * Math.PI) / 180)} ${50 - 42 * Math.cos((a * Math.PI) / 180)}`
const arc = (a: number, b: number) => (a > b ? arcOf(b, a) : arcOf(a, b))
const arcOf = (a: number, b: number) => `M${point(a)}A42 42 0 ${b - a > 180 ? 1 : 0} 1 ${point(b)}`
/** Knob whose whole cell can be touched. Swipe right to turn it up, left to turn it down, double-tap to reset. */
function Dial({ title, name, value, min = -1, max = 1, reset = 0, color = 'var(--deck)', format, onChange }: { title: string; name: string; value: number; min?: number; max?: number; reset?: number; color?: string; format: (v: number) => string; onChange: (v: number) => void }) {
  const drag = useDrag({ value, min, max, reset, onChange, travel: () => 190, axis: 'x', detent: min < 0 ? 0 : undefined })
  const a = ((value - min) / (max - min)) * 2 * SWEEP - SWEEP
  const from = min < 0 ? 0 : -SWEEP
  return (
    <div className="rdial" {...drag} aria-label={name} aria-valuetext={format(value)}>
      <svg viewBox="0 0 100 100" aria-hidden>
        <path d={arc(-SWEEP, SWEEP)} className="track" />
        {Math.abs(a - from) > 1 && <path d={arc(from, a)} style={{ stroke: color }} />}
        <path d="M50 14V34" className="mark" transform={`rotate(${a} 50 50)`} />
      </svg>
      <span><b>{title}</b><output>{format(value)}</output></span>
    </div>
  )
}

function PlayKeys({ d }: { d: DeckId }) {
  const playing = useStore((s) => s.decks[d].playing)
  const synced = useStore((s) => s.decks[d].synced)
  const loaded = useStore((s) => !!s.decks[d].track)
  const n = d + 1
  return (
    <>
      <Key d={d} className="sync" lit={synced} label={`Sync, deck ${n}`} onDown={() => A.toggleSync(d)} onShift={() => A.makeLead(d)}>SYNC</Key>
      <Key d={d} className="cue" color="#f2a23a" lit={loaded && !playing} label={`Cue, deck ${n}`} onDown={() => A.cueDown(d)} onUp={() => A.cueUp(d)} onShift={() => A.stop(d)}>CUE</Key>
      <Key d={d} className="play" color="#35d46a" lit={playing} label={`${playing ? 'Pause' : 'Play'}, deck ${n}`} onDown={() => A.togglePlay(d)}><Icon d={playing ? ICONS.pause : ICONS.play} size={22} fill /></Key>
    </>
  )
}

// ---- one deck ----------------------------------------------------------------------------------

function Pad({ d, i }: { d: DeckId; i: number }) {
  const { mode, color, lit, top, sub, off, cue, sample } = usePadFace(d, i)
  const empty = mode === 'sampler' && !sample
  const text = empty ? 'Empty' : mode === 'fx' && i === 3 ? 'on computer' : sub
  return (
    <Key d={d} className={`pad ${cue && mode === 'cue' ? 'has' : ''}`} color={color} lit={lit} disabled={off || empty} label={`Pad ${i + 1}, deck ${d + 1}: ${top} ${text}`} onDown={() => A.padDown(d, i)} onUp={() => A.padUp(d, i)} onShift={() => A.padShift(d, i)}>
      <b>{top}</b><small>{text}</small>
    </Key>
  )
}

/** The board's beatmatch arrows: which way to move the tempo fader, and which way to push the wheel. */
function Guide({ d }: { d: DeckId }) {
  const el = useRef<HTMLDivElement>(null)
  const last = useRef('')
  useFrame(() => {
    const g = guideFor(d)
    const sig = Object.entries(g).filter(([, v]) => v).map(([k]) => k).join(' ') || 'none'
    if (sig !== last.current) el.current!.dataset.on = last.current = sig
  })
  return <div className="rguide" ref={el} aria-hidden><i className="slower">▲</i><i className="rev">◀</i><i className="fwd">▶</i><i className="faster">▼</i></div>
}

export function DeckView({ d }: { d: DeckId }) {
  const k = useStore((s) => s.decks[d])
  const rack = useStore((s) => s.racks[d])
  const shift = useStore((s) => s.shift[d])
  const style = useStore((s) => s.settings.keyStyle)
  const t = k.track
  const n = d + 1
  const mode = PAD_MODES.indexOf(k.padMode)
  const names = ['Hot cue', 'Loop', 'Slicer', 'Sampler', 'TonePlay', 'Effects', 'Slice loop', 'Jump']
  return (
    <section className="rd" data-deck={d} aria-label={`Deck ${n}`}>
      <div className="rd-a">
        <header>
          <strong>{k.loading ? `Loading ${k.loading}` : (t?.title ?? 'Empty deck')}</strong>
          {t && <span className="num">{t.bpm ? (t.bpm * k.tempo).toFixed(1) : '--'}</span>}
          {t && <span>{keyText(A.keyNow(t.key, k.keyShift), style)}</span>}
          {t && <Live className="num" read={() => '-' + clock(t.duration - engine.position(d))} />}
        </header>
        <div className="rd-wave"><ScrollWave d={d} /></div>
        <Overview d={d} />
        <div className="rd-mid">
          <div className="col">
            <Key d={d} lit={k.quantize} label={`Quantize, deck ${n}`} onDown={() => A.toggleOpt(d, 'quantize')} onShift={() => A.setRange(d, A.RANGES[(A.RANGES.indexOf(k.range) + 1) % A.RANGES.length])}>{shift ? 'RANGE' : 'Q'}</Key>
            <Key d={d} lit={shift ? k.vinyl : k.slip} label={`Slip, deck ${n}`} onDown={() => A.toggleOpt(d, 'slip')} onShift={() => A.patchDeck(d, { vinyl: !k.vinyl })}>{shift ? 'VINYL' : 'SLIP'}</Key>
            <Guide d={d} />
          </div>
          <Jog d={d} />
          <div className="rd-tempo">
            <small className="num">{((k.tempo - 1) * 100).toFixed(1)}%</small>
            <Fader value={(k.tempo - 1) / k.range} min={-1} max={1} reset={0} detent={0} invert name={`Tempo, deck ${n}`} color={k.synced ? '#ff3340' : '#fff'} format={(v) => (v * k.range * 100).toFixed(1) + '%'} onChange={(v) => A.setTempo(d, 1 + v * k.range)} />
            <small>±{pct(k.range)}</small>
          </div>
        </div>
      </div>
      <div className="rd-b">
        <div className="rd-fx">
          <Key d={d} lit={rack.on} label={`Effects on, deck ${n}`} onDown={() => A.toggleRack(d)} onShift={() => A.nextRackFx(d, 0)}>FX ON</Key>
          <Dial title="DEPTH" name={`Effect depth, deck ${n}`} min={0} max={1} reset={0.5} value={rack.depth} format={pct} onChange={(depth) => A.setRack(d, { depth })} />
          <Dial title="BEAT" name={`Effect beat, deck ${n}`} min={0} max={1} reset={0.5} value={rack.beat} format={(v) => fmtDiv(rackBeats(v))} onChange={(v) => A.setMacro(d, v)} />
          <small className="rd-fxname">{rack.slots.filter((s) => s.on).map((s) => FX[s.id].name).join(', ') || FX[rack.slots[0].id].name}</small>
        </div>
        <div className="rd-loop">
          <Key d={d} lit={k.loopOn || k.loopIn !== null} flash={k.loopEdit === 'in'} label={`Loop in, deck ${n}`} onDown={() => A.loopPoint(d, 'in')} onShift={() => A.resizeLoop(d, 0.5)}>IN</Key>
          <Key d={d} label={`Halve loop, deck ${n}`} onDown={() => A.resizeLoop(d, 0.5)}>½</Key>
          <Key d={d} className="wide" lit={k.loopOn} label={`Loop on, deck ${n}`} onDown={() => A.toggleLoop(d)}>LOOP {fmtDiv(k.loopBeats)}</Key>
          <Key d={d} label={`Double loop, deck ${n}`} onDown={() => A.resizeLoop(d, 2)}>2×</Key>
          <Key d={d} lit={k.loopOn} flash={k.loopEdit === 'out'} label={`Loop out, deck ${n}`} onDown={() => A.loopPoint(d, 'out')} onShift={() => A.resizeLoop(d, 2)}>OUT</Key>
          <Key d={d} className="wide" color="#fff" disabled={!t} label={`Sample deck ${n}`} onDown={() => void A.grabPart(d)}>Sample</Key>
        </div>
        <div className="rd-modes">
          {MODE_KEYS.map((m, i) => (
            <Key key={m.text} d={d} color="#fff" lit={mode % 4 === i} label={`${m.text} pads, deck ${n}`} onDown={() => A.setPadMode(d, m.main)} onShift={() => A.setPadMode(d, m.alt)}>{names[(shift ? i + 4 : mode % 4 === i ? mode : i)]}</Key>
          ))}
        </div>
        <div className="rd-pads">{Array.from({ length: 8 }, (_, i) => <Pad key={i} d={d} i={i} />)}</div>
        <div className="rd-keys">
          <Btn className="rk" lit={shift} label={`Shift, deck ${n}`} onDown={() => shiftDown(d)} onUp={() => shiftUp(d)}>SHIFT</Btn>
          <PlayKeys d={d} />
        </div>
      </div>
    </section>
  )
}

// ---- mixer -------------------------------------------------------------------------------------

function Channel({ d }: { d: DeckId }) {
  const m = useStore((s) => s.mixer)
  const n = d + 1
  const L = `deck ${n}`
  return (
    <div className="rm-knobs" data-deck={d}>
      <Dial title="GAIN" name={`Gain, ${L}`} value={m.trim[d]} format={(v) => fmtDb(trimDb(v))} onChange={(v) => A.setTrim(d, v)} />
      {(['High', 'Mid', 'Low'] as const).map((t, i) => <Dial key={t} title={t.toUpperCase()} name={`${t} EQ, ${L}`} value={m.eq[d][2 - i]} format={eqLabel} onChange={(v) => A.setEq(d, 2 - i, v)} />)}
      <Dial title="FILTER" name={`Filter, ${L}`} value={m.filter[d]} format={filterText} onChange={(v) => A.setFilter(d, v)} />
      <Key lit={m.cue[d]} color="#f2a23a" label={`Headphones, ${L}`} onDown={() => A.togglePfl(d)}><Icon d={ICONS.phones} size={18} /> {n}</Key>
    </div>
  )
}
function Volume({ d }: { d: DeckId }) {
  const v = useStore((s) => s.mixer.fader[d])
  return (
    <div className="rm-vol" data-deck={d}>
      <Meter read={() => engine.levels.ch[d]} />
      <Fader value={v} name={`Volume, deck ${d + 1}`} color="var(--deck)" format={pct} onChange={(x) => A.setFader(d, x)} />
    </div>
  )
}

/** BROWSER and LOAD: swipe or tap the arrows to move through the songs, tap the name to switch to playlists. */
function Browser() {
  const t = useStore((s) => s.tracks[0])
  const chosen = useStore((s) => s.selected.length > 0)
  const lists = useStore((s) => s.browse === 'lists')
  const view = useStore((s) => s.view)
  const list = useStore((s) => (s.view.kind === 'playlist' ? s.playlists.find((p) => p.id === (s.view as { id: string }).id)?.name : null))
  const style = useStore((s) => s.settings.keyStyle)
  const where = { all: 'All songs', favorites: 'Favorites', recent: 'Recently played', missing: 'Missing files', match: 'Suggested', tag: 'Tag', playlist: list ?? 'Playlist' }[view.kind]
  const swipe = useRef<{ id: number; x: number; moved: boolean } | null>(null)
  return (
    <div className="rm-browse">
      <Key d={0} className="load" color="var(--a)" label="Load deck 1" onDown={() => A.loadSelected(0)}>LOAD 1</Key>
      <Key label={lists ? 'Previous playlist' : 'Previous song'} onDown={() => A.browseBy(-1)}><Icon d={ICONS.left} /></Key>
      <button
        className="rm-pick" aria-label="Browser"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          swipe.current = { id: e.pointerId, x: e.clientX, moved: false }
        }}
        onPointerMove={(e) => {
          const s = swipe.current
          if (s?.id !== e.pointerId) return
          while (Math.abs(e.clientX - s.x) > 26) {
            const by = e.clientX > s.x ? 1 : -1
            s.x += by * 26
            s.moved = true
            A.browseBy(by)
          }
        }}
        onPointerUp={() => {
          if (swipe.current && !swipe.current.moved) A.browsePress(false)
          swipe.current = null
        }}
        onPointerCancel={() => (swipe.current = null)}
      >
        <small className={lists ? 'on' : ''}>{where}</small>
        <span>{!t ? 'No songs yet' : chosen ? t.title : 'Pick a song'}</span>
        {chosen && t?.bpm && <small className="num">{t.bpm.toFixed(1)} {keyText(t.key, style)}</small>}
      </button>
      <Key label={lists ? 'Next playlist' : 'Next song'} onDown={() => A.browseBy(1)}><Icon d={ICONS.right} /></Key>
      <Key d={1} className="load" color="var(--b)" label="Load deck 2" onDown={() => A.loadSelected(1)}>LOAD 2</Key>
    </div>
  )
}

function Mini({ d }: { d: DeckId }) {
  const k = useStore((s) => s.decks[d])
  const t = k.track
  return (
    <div className="rm-mini" data-deck={d}>
      <b>{d + 1}</b><span>{k.loading ? 'Loading' : (t?.title ?? 'Empty')}</span>
      {t && <small className="num">{t.bpm ? (t.bpm * k.tempo).toFixed(1) : '--'} <Live read={() => '-' + clock(t.duration - engine.position(d))} /></small>}
    </div>
  )
}

export function MixerView() {
  const m = useStore((s) => s.mixer)
  const guide = useStore((s) => s.guide)
  const match = useStore((s) => s.view.kind === 'match')
  const output = useStore((s) => s.settings.output)
  return (
    <section className="rm" aria-label="Mixer">
      <Browser />
      <div className="rm-main">
        <Channel d={0} />
        <Volume d={0} />
        <div className="rm-mid">
          <Dial title="MASTER" name="Master volume" color="#fff" min={0} max={1} reset={0.85} value={m.master} format={volume} onChange={(master) => A.patchMixer({ master })} />
          <Dial title="PHONES" name="Headphone volume" color="#fff" min={0} max={1} reset={0.7} value={m.phones} format={volume} onChange={(phones) => A.patchMixer({ phones })} />
          <Key lit={m.cueMix > 0} color="#f2a23a" label="Master in headphones" onDown={() => A.patchMixer({ cueMix: m.cueMix > 0 ? 0 : 0.5 })}><Icon d={ICONS.phones} size={15} /> Mix</Key>
          {output === 'single' && <Key lit={m.monitor === 'cue'} color="#f2a23a" label="Speakers play" onDown={() => A.patchMixer({ monitor: m.monitor === 'cue' ? 'master' : 'cue' })}>{m.monitor === 'cue' ? 'Hear cue' : 'Hear mix'}</Key>}
          <Key lit={match} color="#fff" label="Assistant" onDown={() => A.toggleAssist()}>Suggest</Key>
          <Key lit={guide} color="#fff" label="Beatmatch guide" onDown={() => A.toggleGuide()}>Guide</Key>
          <div className="rm-master"><Meter stereo read={() => engine.levels.master} /></div>
        </div>
        <Volume d={1} />
        <Channel d={1} />
      </div>
      {([0, 1] as const).map((d) => <div key={d} className={`rm-keys k${d}`} data-deck={d}><Mini d={d} /><PlayKeys d={d} /></div>)}
      <div className="rm-xf">
        <b>1</b>
        <Fader axis="x" min={-1} max={1} reset={0} detent={0} value={m.xf} name="Crossfader" onChange={A.setXf} format={(v) => (v === 0 ? 'Centre' : pct(Math.abs(v)) + ' deck ' + (v < 0 ? 1 : 2))} />
        <b>2</b>
      </div>
    </section>
  )
}

// ---- the page ----------------------------------------------------------------------------------

const VIEWS = [['board', 'Board'], ['deck1', 'Deck 1'], ['mixer', 'Mixer'], ['deck2', 'Deck 2']] as const
type View = (typeof VIEWS)[number][0]
const KEY = 'crossfade-dj.view'

export function Remote() {
  const link = useSyncExternalStore(linkState.subscribe, linkState.get)
  const phone = isPhone()
  const full = useFullscreen()
  const locked = useStore((s) => s.audio === 'locked')
  const toasts = useStore((s) => s.toasts)
  const list = phone ? VIEWS.slice(1) : VIEWS
  const [view, setView] = useState<View>(() => {
    const v = localStorage.getItem(KEY)
    return list.find((x) => x[0] === v)?.[0] ?? (phone ? 'deck1' : 'board')
  })
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    const t = link === 'connecting' && setTimeout(() => setSlow(true), 12_000)
    return () => void (t && clearTimeout(t))
  }, [link])
  const go = (v: View) => {
    setView(v)
    localStorage.setItem(KEY, v)
  }
  const message = {
    connecting: ['Connecting to the computer', slow ? 'This is taking long. Check that Crossfade is open on the computer with the link turned on, and that both are online.' : 'Keep Crossfade open on it.'],
    away: ['Lost the computer', 'This page reconnects by itself. Check that Crossfade is open there and that both are on the same Wi-Fi.'],
    blocked: ['The network keeps the two apart', 'The computer was found, but it can not be reached directly. Put both on the same Wi-Fi, not a guest network, and turn off any VPN. This page keeps trying.'],
    unable: ['This browser can not connect', 'It does not allow direct connections between devices (WebRTC). On an iPhone or iPad, Lockdown Mode switches them off.'],
    refused: ['This link is not valid any more', 'On the computer, choose "Use an iPad or phone" and scan the code again.'],
    old: ['The two are different versions', 'Restart Crossfade on the computer, then reload this page.'],
  }
  return (
    <div className="app remote">
      <nav className="rnav" role="tablist">
        {list.map(([v, name]) => <button key={v} role="tab" aria-selected={v === view} onPointerDown={() => go(v)} onClick={() => go(v)}>{name}</button>)}
        {full.can && <button className="rfull" aria-label={full.on ? 'Exit full screen' : 'Full screen'} aria-pressed={full.on} onClick={full.toggle}><Icon d={ICONS.full} size={18} /></button>}
      </nav>
      <main className="rview" inert={link !== 'on'}>
        {view === 'board' ? <Board remote /> : view === 'mixer' ? <MixerView /> : <DeckView key={view} d={view === 'deck1' ? 0 : 1} />}
      </main>
      {link !== 'on' ? (
        <div className="rmsg" role="alert"><h2>{message[link][0]}</h2><p>{message[link][1]}</p></div>
      ) : locked && view !== 'board' ? (
        <p className="rnote">Click once in Crossfade on the computer to turn the sound on.</p>
      ) : null}
      <div className="toasts" role="status">{toasts.slice(-1).map((t) => <div key={t.id} className={t.kind}><span>{t.text}</span></div>)}</div>
    </div>
  )
}
