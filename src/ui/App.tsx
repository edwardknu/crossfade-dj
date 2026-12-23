import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useShortcuts } from '../input/useShortcuts'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { importFiles } from '../state/library'
import { dismissToast, get, set, useStore, type Dock, type Layout, type Screen } from '../state/store'
import { Board } from './board'
import { Btn, Icon, ICONS } from './controls'
import { clock, DeckFull, DeckTablet } from './deck'
import { Dialogs } from './dialogs'
import { filesFrom } from './files'
import { Library } from './library'
import { Crossfader, Mixer } from './mixer'
import { EffectsPanel, FxQuick, PadsBoth, RecordingsPanel, SamplerPanel } from './panels'
import { useFrame } from './raf'
import { Studio, StudioTop } from './studio'
import { ScrollWave } from './wave'
import { activeWindow, secondWindow, useWin, watchActive, Win } from './windows'

function useLayout(): Layout {
  const pref = useStore((s) => s.settings.layout)
  const win = useWin()
  const pick = (): Layout => {
    const w = win.innerWidth
    const h = win.innerHeight
    if (w < 900 || (h > w && w < 1100)) return 'compact'
    return win.matchMedia('(pointer: coarse)').matches || w < 1180 || h < 600 ? 'tablet' : 'desktop'
  }
  const [auto, setAuto] = useState(pick)
  useEffect(() => {
    const f = () => setAuto(pick())
    f()
    win.addEventListener('resize', f)
    return () => win.removeEventListener('resize', f)
  }, [win])
  return pref === 'auto' ? auto : pref
}

function TopBar({ wide }: { wide?: boolean }) {
  const rec = useStore((s) => s.rec)
  const audio = useStore((s) => s.audio)
  const linked = useStore((s) => s.link.devices.length)
  const time = useRef<HTMLSpanElement>(null)
  const win = useWin()
  const document = win.document
  useFrame(() => {
    if (time.current && engine) time.current.textContent = rec === 'idle' ? '' : clock(engine.recorder?.seconds ?? 0)
  })
  const full = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}))
  const record = (
    <div className="rec">
      <Btn className={rec === 'recording' ? 'live' : ''} lit={rec !== 'idle'} color="#e5484d" hint="Record the master output" label={rec === 'idle' ? 'Record' : 'Stop recording'} onUp={() => void A.toggleRecord()}>
        <i className="dot" /> {rec === 'idle' ? (wide ? 'REC' : 'Record') : 'Stop'}
      </Btn>
      {rec !== 'idle' && <Btn onDown={A.pauseRecord}>{rec === 'paused' ? 'Resume' : 'Pause'}</Btn>}
      <span ref={time} className="num" />
    </div>
  )
  const board = win === window && <Btn hint="Show the Inpulse 300 MK2 board here. You can open this software in its own window from there." onUp={() => set({ screen: 'board' })}>Board</Btn>
  const tools = (
    <>
      {'requestFullscreen' in document.documentElement && <Btn className="icon" label="Full screen" hint="Full screen" onUp={full}><Icon d={ICONS.full} /></Btn>}
      {!matchMedia('(pointer: coarse)').matches && <Btn className="icon" lit={linked > 0} label="Use an iPad or phone" hint={linked ? `${linked} connected` : 'Use an iPad or phone as the board'} onUp={() => set({ dialog: { kind: 'link' } })}><Icon d="M4 4h11v16H4zM8 17.5h3M18 8h3v12h-6" /></Btn>}
      <Btn className="icon" label="Help" hint="Help and first-mix guide" onUp={() => set({ dialog: { kind: 'help' } })}><Icon d={ICONS.help} /></Btn>
      <Btn className="icon" label="Settings" hint="Settings" onUp={() => set({ dialog: { kind: 'settings' } })}><Icon d={ICONS.gear} /></Btn>
    </>
  )
  if (wide) return <StudioTop rec={record} tools={<div className="st-tools">{board}{tools}</div>} />
  return (
    <header className="top">
      <h1>Crossfade</h1>
      {audio === 'locked' && <button className="unlock" onClick={() => void engine.resume()}>Tap to turn sound on</button>}
      <div className="top-right">
        {board}
        {record}
        <Btn className="icon" label="Zoom waveforms out" hint="Zoom waveforms out" onDown={() => A.setZoom(get().zoom / 1.3)}><Icon d={ICONS.minus} /></Btn>
        <Btn className="icon" label="Zoom waveforms in" hint="Zoom waveforms in" onDown={() => A.setZoom(get().zoom * 1.3)}><Icon d={ICONS.plus} /></Btn>
        {tools}
      </div>
    </header>
  )
}

const NAMES: Record<Dock, string> = { pads: 'Pads', library: 'Library', effects: 'Effects', sampler: 'Sampler', recordings: 'Recordings' }

function Tabs({ list, value, onChange }: { list: Dock[]; value: Dock; onChange: (d: Dock) => void }) {
  const fxOn = useStore((s) => Object.values(s.fx).filter((u) => u.on).length)
  return (
    <div className="tabs-row" role="tablist">
      {list.map((t) => (
        <button key={t} role="tab" aria-selected={t === value} onClick={() => onChange(t)}>
          {NAMES[t]}
          {t === 'effects' && fxOn > 0 && <small>{fxOn}</small>}
        </button>
      ))}
    </div>
  )
}

function Panel({ dock, touch }: { dock: Dock; touch: boolean }) {
  if (dock === 'pads') return <PadsBoth />
  if (dock === 'effects') return <EffectsPanel />
  if (dock === 'sampler') return <SamplerPanel />
  if (dock === 'recordings') return <RecordingsPanel />
  return <Library rowHeight={touch ? 44 : 30} />
}

const Waves = () => (
  <div className="waves">
    <ScrollWave d={0} />
    <ScrollWave d={1} />
  </div>
)

function Tablet() {
  const dock = useStore((s) => s.dock)
  return (
    <>
      <Waves />
      <main className="decks">
        <DeckTablet d={0} />
        <Mixer />
        <DeckTablet d={1} />
      </main>
      <section className="dock" aria-label="Pads, library and effects">
        <div className="dock-bar">
          <Tabs list={['pads', 'library', 'effects', 'sampler', 'recordings']} value={dock} onChange={(d) => set({ dock: d })} />
          <FxQuick />
        </div>
        <div className="panel"><Panel dock={dock} touch /></div>
      </section>
    </>
  )
}

function Compact() {
  const [pane, setPane] = useState<'a' | 'mixer' | 'b' | 'more'>('more')
  const dock = useStore((s) => s.dock)
  const cur = dock === 'pads' ? 'library' : dock
  const playing = [useStore((s) => s.decks[0].playing), useStore((s) => s.decks[1].playing)]
  const go = (p: typeof pane) => {
    setPane(p)
    if (p === 'a' || p === 'b') A.focusDeck(p === 'a' ? 0 : 1)
  }
  return (
    <>
      <Waves />
      <div className="tabs-row pane-tabs" role="tablist">
        {([['a', 'Deck 1'], ['mixer', 'Mixer'], ['b', 'Deck 2']] as const).map(([p, n]) => (
          <button key={p} role="tab" aria-selected={pane === p} onClick={() => go(p)}>{n}</button>
        ))}
        {(['library', 'effects', 'sampler', 'recordings'] as Dock[]).map((t) => (
          <button key={t} role="tab" aria-selected={pane === 'more' && cur === t} onClick={() => { set({ dock: t }); go('more') }}>{NAMES[t]}</button>
        ))}
      </div>
      <main className="pane">
        {pane === 'a' && <DeckFull d={0} />}
        {pane === 'b' && <DeckFull d={1} />}
        {pane === 'mixer' && <Mixer />}
        {pane === 'more' && <div className="panel"><Panel dock={cur} touch /></div>}
      </main>
      {pane !== 'mixer' && (
        <footer className="mini">
          {([0, 1] as const).map((d) => (
            <Btn key={d} className={`play mini-${d}`} lit={playing[d]} color="#4fb35a" label={`${playing[d] ? 'Pause' : 'Play'}, deck ${d ? '2' : '1'}`} onDown={() => A.togglePlay(d)}>
              <Icon d={playing[d] ? ICONS.pause : ICONS.play} fill />
            </Btn>
          ))}
          <Crossfader />
        </footer>
      )}
    </>
  )
}

function Toasts() {
  const list = useStore((s) => s.toasts)
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <div key={t.id} className={t.kind}>
          <span>{t.text}</span>
          {t.action && <button onClick={() => { t.action!.run(); dismissToast(t.id) }}>{t.action.label}</button>}
          <button className="icon" aria-label="Dismiss" onClick={() => dismissToast(t.id)}><Icon d={ICONS.close} size={13} /></button>
        </div>
      ))}
    </div>
  )
}

/** The main window shows the board or the software. A second window, when open, shows the other one. */
export function App() {
  const screen = useStore((s) => s.screen)
  const popup = useStore((s) => s.popup)
  const other = popup ? secondWindow() : null
  useEffect(() => {
    // Leaving mid-set would stop the music.
    const leave = (e: BeforeUnloadEvent) => {
      const s = get()
      if (s.rec !== 'idle' || s.decks.some((d) => d.playing)) e.preventDefault()
    }
    addEventListener('beforeunload', leave)
    return () => removeEventListener('beforeunload', leave)
  }, [])
  return (
    <>
      <Shell show={screen} />
      {other && createPortal(
        <Win value={other}><Shell show={screen === 'board' ? 'software' : 'board'} /></Win>,
        other.document.getElementById('root')!,
      )}
    </>
  )
}

/** Dialogs open in the window that asked for them. */
function DialogsHere() {
  const win = useWin()
  const open = useStore((s) => s.dialog !== null)
  const popup = useStore((s) => s.popup)
  const here = useMemo(() => activeWindow() === win, [open, popup, win])
  return here ? <Dialogs /> : null
}

function Shell({ show }: { show: Screen }) {
  const win = useWin()
  const layout = useLayout()
  const audio = useStore((s) => s.audio)
  const err = useStore((s) => s.audioError)
  const focus = useStore((s) => s.focus)
  useShortcuts()

  useEffect(() => watchActive(win), [win])
  useEffect(() => {
    // Safari zooms the whole page on pinch unless its own gesture events are cancelled.
    const no = (e: Event) => e.preventDefault()
    win.addEventListener('gesturestart', no)
    win.addEventListener('dragover', no)
    const drop = (e: DragEvent) => {
      e.preventDefault()
      if (e.dataTransfer && !e.dataTransfer.getData('text/x-track')) void filesFrom(e.dataTransfer).then((f) => void (f.length && importFiles(f)))
    }
    win.addEventListener('drop', drop)
    return () => {
      win.removeEventListener('gesturestart', no)
      win.removeEventListener('dragover', no)
      win.removeEventListener('drop', drop)
    }
  }, [win])

  if (show === 'board' && audio !== 'failed')
    return (
      <div className="app on-board" data-focus={focus}>
        <Board />
        <DialogsHere />
        <Toasts />
      </div>
    )
  return (
    <div className={`app ${layout === 'desktop' ? 'studio' : layout}`} data-focus={focus}>
      <TopBar wide={layout === 'desktop'} />
      {audio === 'failed' ? <div className="empty"><h2>No sound engine</h2><p>{err}</p></div> : layout === 'desktop' ? <Studio /> : layout === 'tablet' ? <Tablet /> : <Compact />}
      <DialogsHere />
      <Toasts />
    </div>
  )
}
