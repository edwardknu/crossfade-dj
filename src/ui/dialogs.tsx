import { useEffect, useRef, useState, type ReactNode } from 'react'
import { recordingFormats } from '../engine/recorder'
import { listOutputs, probeOutputs } from '../engine/outputs'
import { ACTIONS, chord, defaultBindings, keyLabel, rebind, type ActionDef } from '../input/shortcuts'
import { parseKey, keyName } from '../analysis/key'
import { engine, setOutput } from '../state/audio'
import { addPracticeTracks, exportBackup, importBackup, refreshStorage, updateTrack } from '../state/library'
import { get, set, toast, useStore, type Settings } from '../state/store'
import { Choice } from './controls'
import { canLink, pickWithInput } from './files'
import { startLink, stopLink } from '../link/host'
import { Qr } from './qr'
import { useWin } from './windows'

const close = () => set({ dialog: null })

function Modal({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); close() }} onPointerDown={(e) => e.target === ref.current && close()}>
      <div className="dlg">
        <header>
          <h2>{title}</h2>
          <button onClick={close}>Close</button>
        </header>
        <div className="dlg-body">{children}</div>
      </div>
    </dialog>
  )
}

export function Dialogs() {
  const d = useStore((s) => s.dialog)
  if (!d) return null
  if (d.kind === 'help') return <Help />
  if (d.kind === 'link') return <LinkDialog />
  if (d.kind === 'settings') return <SettingsDialog tab={d.tab} />
  if (d.kind === 'edit') return <EditTracks ids={d.ids} />
  if (d.kind === 'confirm')
    return (
      <Modal title={d.title}>
        <p>{d.body}</p>
        <div className="row end">
          <button onClick={close}>Cancel</button>
          <button className="danger" autoFocus onClick={() => { close(); d.run() }}>{d.yes}</button>
        </div>
      </Modal>
    )
  return <Prompt {...d} />
}

function Prompt({ title, value, yes, run }: { title: string; value: string; yes: string; run: (v: string) => void }) {
  const [v, setV] = useState(value)
  return (
    <Modal title={title}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) { close(); run(v.trim()) } }}>
        <input autoFocus aria-label="Name" value={v} onChange={(e) => setV(e.target.value)} />
        <div className="row end">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" disabled={!v.trim()}>{yes}</button>
        </div>
      </form>
    </Modal>
  )
}

function EditTracks({ ids }: { ids: string[] }) {
  const tracks = get().tracks.filter((t) => ids.includes(t.id))
  const one = tracks.length === 1 ? tracks[0] : null
  const common = [...new Set(tracks.flatMap((t) => t.tags))].filter((g) => tracks.every((t) => t.tags.includes(g)))
  const [f, setF] = useState({ title: one?.title ?? '', artist: one?.artist ?? '', album: one?.album ?? '', key: one?.key != null ? keyName(one.key) : '', tags: common.join(', ') })
  const save = () => {
    const key = f.key.trim() ? parseKey(f.key) : null
    if (f.key.trim() && key === null) return toast('Write the key like Am, F# or 8A.', 'warn')
    const tags = [...new Set(f.tags.split(',').map((x) => x.trim()).filter(Boolean))]
    for (const t of tracks)
      updateTrack(t.id, {
        ...(one ? { title: f.title.trim() || t.title, key } : key !== null ? { key } : {}),
        ...(one || f.artist ? { artist: f.artist.trim() } : {}), ...(one || f.album ? { album: f.album.trim() } : {}),
        tags: [...new Set([...t.tags.filter((g) => !common.includes(g)), ...tags])],
      })
    close()
  }
  const field = (k: keyof typeof f, label: string, hint?: string) => (
    <label className="field">
      {label}
      <input value={f[k]} placeholder={hint} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  )
  return (
    <Modal title={one ? 'Edit track info' : `Edit ${tracks.length} tracks`}>
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        {one && field('title', 'Title')}
        {field('artist', 'Artist', one ? '' : 'Leave blank to keep as is')}
        {field('album', 'Album', one ? '' : 'Leave blank to keep as is')}
        {field('key', 'Key', 'Am or 8A')}
        {field('tags', 'Tags', 'Separate with commas: warm-up, vocal')}
        {one && (
          <p className="dim">
            {one.fileName}
            {one.path && `, in ${one.path}`}. {(one.size / 1e6).toFixed(1)} MB.{' '}
            {one.source === 'copy' ? 'A copy is stored in this browser.' : one.source === 'link' ? 'Linked to the original file.' : 'The file is missing.'}
          </p>
        )}
        <div className="row end">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary">Save changes</button>
        </div>
      </form>
    </Modal>
  )
}

// ---- settings ----------------------------------------------------------------------------------

const patch = (p: Partial<Settings>) => set((s) => ({ settings: { ...s.settings, ...p } }))

function Check({ k, label, hint }: { k: 'autoGain' | 'protectDeck' | 'barSync'; label: string; hint: string }) {
  const v = useStore((s) => s.settings[k])
  return (
    <label className="check">
      <input type="checkbox" checked={v} onChange={(e) => patch({ [k]: e.target.checked })} />
      <span>
        {label}
        <small>{hint}</small>
      </span>
    </label>
  )
}

const TABS = ['audio', 'playing', 'library', 'keys'] as const
const TAB_NAMES = { audio: 'Sound and headphones', playing: 'Playing', library: 'Library and backup', keys: 'Keyboard' }

function SettingsDialog({ tab }: { tab?: string }) {
  const [t, setT] = useState<(typeof TABS)[number]>((tab as 'audio') ?? 'audio')
  return (
    <Modal title="Settings" wide>
      <Choice name="Settings section" value={t} options={TABS.map((v) => ({ v, label: TAB_NAMES[v] }))} onChange={setT} className="tabs" />
      {t === 'audio' ? <AudioSettings /> : t === 'playing' ? <PlayingSettings /> : t === 'library' ? <LibrarySettings /> : <KeySettings />}
    </Modal>
  )
}

function AudioSettings() {
  const s = useStore((x) => x.settings)
  const [devs, setDevs] = useState<MediaDeviceInfo[]>([])
  const sup = engine && get().audio !== 'failed' ? probeOutputs(engine.ctx) : { multi: false, channels: 2, device: false }
  useEffect(() => void listOutputs().then(setDevs).catch(() => {}), [])
  const unlock = () => void listOutputs(true).then(setDevs).catch(() => toast('Device names stay hidden until the browser is allowed to use the microphone. Nothing is recorded from it.', 'warn'))
  const ms = engine ? Math.round(((engine.ctx.baseLatency || 0) + (engine.ctx.outputLatency || 0)) * 1000) : 0
  const opt = (v: Settings['output'], title: string, body: string, ok: boolean) => (
    <label className={`option ${ok ? '' : 'off'}`}>
      <input type="radio" name="out" checked={s.output === v} disabled={!ok} onChange={() => void setOutput(v)} />
      <span>
        {title}
        <small>{body}</small>
      </span>
    </label>
  )
  return (
    <>
      <h3>How headphones are connected</h3>
      {opt('single', 'One output', 'Speakers or headphones only. The mixer gets a switch to hear either the mix or the cued deck, but not both separately.', true)}
      {opt('split', 'DJ splitter cable', 'Works on every device, iPad included. The mix goes to the left side and your headphones to the right, both in mono. Needs a "DJ splitter" cable.', true)}
      {opt('multi', 'DJ controller or USB interface', sup.multi ? `This output has ${sup.channels} channels. The mix uses 1 and 2, headphones use 3 and 4.` : `Needs a sound device with four or more outputs, chosen as the system output. The current one offers ${sup.channels}.`, sup.multi)}
      {opt('device', 'Second sound device', sup.device ? 'For example speakers on the headphone jack and USB headphones. The headphone side runs slightly late, so line beats up using Cue / Mix within the headphones.' : 'This browser cannot send sound to two devices at once. Chrome and Edge on a computer can.', sup.device)}
      {sup.device && (
        <div className="indent">
          <label className="field">
            Headphones are on
            <select value={s.outputDevice} onChange={(e) => void setOutput('device', e.target.value)}>
              <option value="">Choose a device</option>
              {devs.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Output ${i + 1}`}</option>)}
            </select>
          </label>
          {devs.some((d) => !d.label) || !devs.length ? <button onClick={unlock}>Show device names</button> : null}
        </div>
      )}
      <h3>Response</h3>
      <Choice name="Latency" value={s.latency} onChange={(latency) => { patch({ latency }); toast('Reload the page to use the new response setting.') }} options={[{ v: 'interactive', label: 'Fastest' }, { v: 'balanced', label: 'Balanced' }, { v: 'playback', label: 'Safest' }]} />
      <p className="dim">Choose Safest if you hear crackles. Current delay is about {ms} ms at {engine?.ctx.sampleRate / 1000} kHz.</p>
      <h3>Recording format</h3>
      <select aria-label="Recording format" value={s.recFormat} onChange={(e) => patch({ recFormat: e.target.value })}>
        {recordingFormats().map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
    </>
  )
}

function PlayingSettings() {
  const s = useStore((x) => x.settings)
  return (
    <>
      <Check k="barSync" label="Sync lines up bars, not just beats" hint="Beat one lands on beat one. Turn off to keep whichever beat you started on." />
      <Check k="autoGain" label="Match loudness automatically" hint="Sets each deck's gain when a track loads so songs start at a similar level." />
      <Check k="protectDeck" label="Protect a playing deck" hint="Blocks loading or ejecting while a track plays." />
      <h3>Jog wheel</h3>
      <Choice name="Jog wheel" value={s.jogMode} onChange={(jogMode) => patch({ jogMode })} options={[{ v: 'scratch', label: 'Platter scratches, rim nudges' }, { v: 'nudge', label: 'Whole wheel nudges' }]} />
      <h3>Filter resonance</h3>
      <input type="range" min={0} max={1} step={0.05} value={s.filterRes} aria-label="Filter resonance" onChange={(e) => patch({ filterRes: +e.target.value })} />
      <h3>Show keys as</h3>
      <Choice name="Key style" value={s.keyStyle} onChange={(keyStyle) => patch({ keyStyle })} options={[{ v: 'open', label: 'Open key (1m)' }, { v: 'camelot', label: 'Camelot (8A)' }, { v: 'name', label: 'Names (Am)' }]} />
      <h3>Layout</h3>
      <Choice name="Layout" value={s.layout} onChange={(layout) => patch({ layout })} options={[{ v: 'auto', label: 'Automatic' }, { v: 'desktop', label: 'Desktop' }, { v: 'tablet', label: 'Tablet' }, { v: 'compact', label: 'Small screen' }]} />
    </>
  )
}

const gb = (n: number) => (n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB')

function LibrarySettings() {
  const s = useStore((x) => x.settings)
  const st = useStore((x) => x.storage)
  useEffect(() => void refreshStorage(), [])
  const persist = async () => {
    const ok = await navigator.storage?.persist?.()
    await refreshStorage()
    if (!ok) toast('The browser declined for now. Installing the app (Add to Home Screen or Install) usually fixes that.', 'warn')
  }
  return (
    <>
      <h3>Where music is kept</h3>
      <Choice name="Music storage" value={s.storage} onChange={(storage) => patch({ storage })} options={[{ v: 'copy', label: 'Copy into the browser' }, ...(canLink() ? [{ v: 'link' as const, label: 'Link to original files' }] : [])]} />
      <p className="dim">
        {s.storage === 'copy'
          ? 'Songs keep working offline and if you move the originals, but take up space twice.'
          : 'Uses no extra space. The browser may ask for permission again each visit, and moved files must be picked again.'}
        {!canLink() && ' This browser can only copy. Chrome and Edge on a computer can also link.'}
      </p>
      {st && (
        <p>
          {gb(st.used)} used of about {gb(st.quota)} available. {st.persistent ? 'The browser has agreed to keep this data.' : 'The browser may clear this data if the device runs low on space.'}{' '}
          {!st.persistent && <button onClick={() => void persist()}>Ask it to keep my library</button>}
        </p>
      )}
      <h3>Tempo detection</h3>
      <Choice name="Tempo range" value={s.bpmRange} onChange={(bpmRange) => patch({ bpmRange })} options={[{ v: 'auto', label: 'Automatic' }, { v: 'slow', label: '58 to 115' }, { v: 'mid', label: '78 to 155' }, { v: 'fast', label: '98 to 195' }]} />
      <p className="dim">If songs come out at half or double speed, pick the range you play and choose Analyse again.</p>
      <h3>Backup</h3>
      <p>Saves track info, tempo, beatgrids, cues, loops, playlists, tags and settings. It does not include the music files.</p>
      <div className="row">
        <button onClick={exportBackup}>Export backup</button>
        <button onClick={() => void pickWithInput({ multiple: false, accept: '.json,application/json' }).then(([f]) => f && importBackup(f))}>Restore backup</button>
        <button onClick={() => { close(); void addPracticeTracks() }}>Add practice tracks</button>
      </div>
    </>
  )
}

function KeySettings() {
  const keys = useStore((s) => s.keys)
  const [wait, setWait] = useState<string | null>(null)
  const win = useWin()
  useEffect(() => {
    if (!wait) return
    const f = (e: KeyboardEvent) => {
      if (/^(Shift|Control|Alt|Meta)/.test(e.code)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.code === 'Escape') return setWait(null)
      const c = e.code === 'Backspace' ? null : chord(e)
      if (e.code !== 'Backspace' && !c) return
      const { bindings, stolenFrom } = rebind(get().keys, wait, c)
      set({ keys: bindings })
      if (stolenFrom) toast(`${keyLabel(c!)} was taken from "${ACTIONS.find((a) => a.id === stolenFrom)?.label}".`)
      setWait(null)
    }
    win.addEventListener('keydown', f, true)
    return () => win.removeEventListener('keydown', f, true)
  }, [wait, win])
  const groups = [...new Set(ACTIONS.map((a) => a.group))]
  return (
    <>
      <p>Choose an action, then press its new key. Backspace clears it, Escape cancels. "Focused deck" is the one you touched last.</p>
      <button onClick={() => set({ keys: defaultBindings() })}>Restore default keys</button>
      {groups.map((g) => (
        <section key={g} className="keys">
          <h3>{g}</h3>
          {ACTIONS.filter((a) => a.group === g).map((a: ActionDef) => (
            <div key={a.id}>
              <span>{a.label}</span>
              <button className={wait === a.id ? 'on' : ''} onClick={() => setWait(a.id)}>{wait === a.id ? 'Press a key' : keys[a.id]?.map(keyLabel).join(', ') || 'Not set'}</button>
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

// ---- iPad and phone ----------------------------------------------------------------------------

/** Devices are linked by the program that serves the app on your own computer. A website can't do that. */
const onWebsite = () => !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const LinkDialog = () => (onWebsite() ? <LinkNeedsDownload /> : <LinkHere />)

function LinkNeedsDownload() {
  return (
    <Modal title="Use an iPad or phone">
      <p>To use an iPad or phone as the board, Crossfade has to run on your own computer instead of this website. It is free.</p>
      <p><a href="https://github.com/edwardknu/crossfade-dj#run-it-on-this-computer" target="_blank" rel="noreferrer">Get Crossfade for your computer</a></p>
      <p className="dim">That copy starts with an empty library. To take your cues and playlists with you, use Export backup in Settings here and Restore backup there.</p>
    </Modal>
  )
}

function LinkHere() {
  const l = useStore((s) => s.link)
  const [k, setK] = useState(0)
  useEffect(() => {
    if (get().link.state === 'off' || get().link.state === 'error') startLink()
  }, [])
  const url = l.urls[k] ?? l.urls[0]
  return (
    <Modal title="Use an iPad or phone" wide>
      {l.state === 'error' && <><p className="warn">{l.error}</p><button onClick={() => startLink()}>Try again</button></>}
      {l.state === 'starting' && <p>Getting ready.</p>}
      {l.state === 'on' && url && (
        <div className="linkbox">
          <Qr text={url} />
          <div>
            <ol className="steps">
              <li>Put the iPad or phone on the same Wi-Fi or router as this computer.</li>
              <li>Point its camera at the square and tap the link. You can also type <b className="linkurl">{url.replace('http://', '')}</b> in its browser.</li>
              <li>Keep Crossfade open here. This computer plays the sound and holds your songs.</li>
            </ol>
            <p>{l.devices.length ? <><b>Connected:</b> {l.devices.map((d) => d.name).join(', ')}</> : 'Nothing connected yet.'}</p>
            {l.urls.length > 1 && <p>Page doesn't open? <button onClick={() => setK((k + 1) % l.urls.length)}>Try another address</button></p>}
          </div>
        </div>
      )}
      {l.state === 'on' && (
        <>
          <p className="dim">If the page still doesn't open, Windows may be blocking it: when it asks about Node.js, choose Allow. To stop the screen going dark on an iPad or iPhone, open Settings, Display &amp; Brightness, Auto-Lock.</p>
          <p className="dim">Anyone on your network who has this link can use your decks. A new code locks out devices you used before.</p>
          <div className="row">
            <button onClick={() => { stopLink(); close() }}>Turn off</button>
            <button onClick={() => startLink(true)}>Make a new code</button>
          </div>
        </>
      )}
    </Modal>
  )
}

// ---- help --------------------------------------------------------------------------------------

function Help() {
  const keys = useStore((s) => s.keys)
  const k = (id: string) => keys[id]?.[0] && <kbd>{keyLabel(keys[id][0])}</kbd>
  return (
    <Modal title="Your first mix" wide>
      <ol className="steps">
        <li><b>Get two songs.</b> Choose Use practice tracks in the library, or add your own. Songs with a similar BPM are easiest.</li>
        <li><b>Load them.</b> Press 1 beside the first song and 2 beside the second.</li>
        <li><b>Send the crossfader to deck 1</b> (all the way left), then press play on deck 1. {k('play:0')}</li>
        <li><b>Press SYNC on deck 2.</b> {k('sync:1')} It takes on deck 1's speed, and its beats will land on deck 1's beats.</li>
        <li><b>Turn deck 2's Low knob fully left.</b> Two basslines at once sound muddy, so bring deck 2 in without its bass.</li>
        <li><b>Near the end of a section on deck 1, press play on deck 2.</b> {k('play:1')} The numbers on the waveforms count bars. Songs usually change every 8 or 16.</li>
        <li><b>Slide the crossfader slowly to the middle.</b> You now hear both.</li>
        <li><b>Swap the bass.</b> On a bar line, turn deck 1's Low down as you turn deck 2's Low back up.</li>
        <li><b>Slide the crossfader to deck 2</b> and pause deck 1. That's a mix. Load the next song on deck 1 and go again.</li>
      </ol>
      <h3>What the words mean</h3>
      <dl>
        <dt>BPM</dt><dd>Beats per minute: how fast a song is.</dd>
        <dt>Key</dt><dd>The notes a song is built on. The same number, or one either side, with the same letter sounds good together. Good matches are marked in the library while a song plays.</dd>
        <dt>Cue</dt><dd>A saved starting point. Pause somewhere and press CUE to set it. Hold CUE to listen from there.</dd>
        <dt>Hot cues</dt><dd>Eight more saved points per song, on the pads. Tap an empty pad to save one, tap it again to jump there.</dd>
        <dt>Loop</dt><dd>Repeats a few beats. Useful to stretch an intro while you get ready.</dd>
        <dt>Headphone cue</dt><dd>Lets you hear the next song before the audience does. It needs a second output. See Settings.</dd>
      </dl>
      <h3>The board</h3>
      <dl>
        <dt>Two screens</dt><dd>On the board, choose Open software in a new window and drag that window to the other screen. Closing it does not stop the music.</dd>
        <dt>iPad or phone</dt><dd>Choose Use an iPad or phone, then scan the square with its camera. Both hands can then work the board while the songs and sound stay on this computer.</dd>
        <dt>Turning knobs by touch</dt><dd>Touch a knob and swipe right to turn it up, left to turn it down. Tap it twice to put it back.</dd>
        <dt>SHIFT</dt><dd>Hold Shift on the keyboard, or click SHIFT once, then press a button to use the function on its white plate.</dd>
        <dt>Sample a song</dt><dd>Press Sample above the board to put the beats you are hearing on a pad. Then play it with the pads or keys 1 to 8. {k('grab:f')}</dd>
        <dt>TonePlay</dt><dd>Save a hot cue, then press SHIFT + HOT CUE. The pads, or keys 1 to 8, play that spot at different notes. {k('mode-tone:f')}</dd>
      </dl>
      <h3>The software window</h3>
      <p>On a computer it is arranged like DJUCED, the program that comes with the Inpulse 300 MK2, so what you learn here carries over.</p>
      <dl>
        <dt>Layout menu</dt><dd>Top left. Start with 2 decks horizontal. Prepare shows one song large, for setting cues before you play. FX and MIXER beside it hide parts you don't need.</dd>
        <dt>Waveforms</dt><dd>Red is bass, yellow and green are voices and melody, blue is cymbals. White lines are beats, and red marks start each bar. When two songs are in time, their lines meet.</dd>
        <dt>White bars</dt><dd>Under the small waveform. The first marks a good stretch to bring the song in, the last a good stretch to leave it. They are guesses, so trust your ears.</dd>
        <dt>MASTER, SYNC</dt><dd>MASTER is the deck that sets the speed. SYNC makes a deck follow it. The two rows of small lights are both beats: in time, they light up together.</dd>
        <dt>Key arrows</dt><dd>Beside the colored key. They move a song up or down so it fits another one, without changing its speed. Click the number to go back.</dd>
        <dt>Effects</dt><dd>Pick an effect and press ON. DRY/WET sets how much you hear, and 1, 2 and M choose where: deck 1, deck 2 or everything.</dd>
      </dl>
      <h3>Useful keys</h3>
      <p className="keyline">
        {(['play:f', 'cue:0', 'cue:1', 'focus', 'pad:0', 'nudgeBack:f', 'nudgeFwd:f', 'loop:0', 'loop:1', 'sync:0', 'sync:1', 'xfLeft', 'xfRight', 'load:0', 'load:1', 'preview', 'record'] as const).map((id) => (
          <span key={id}>{k(id)} {ACTIONS.find((a) => a.id === id)?.label}</span>
        ))}
      </p>
      <button onClick={() => set({ dialog: { kind: 'settings', tab: 'keys' } })}>See and change every key</button>
    </Modal>
  )
}

