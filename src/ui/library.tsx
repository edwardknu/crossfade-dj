import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { camelot, keyColor, keyName, keysCompatible, openKey } from '../analysis/key'
import { selectTracks, suggest, type SortKey, type View } from '../library/query'
import type { Track } from '../library/types'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { addPracticeTracks, addToPlaylist, analyzeTrack, createPlaylist, deleteTracks, removePlaylist, savePlaylist, updateTrack } from '../state/library'
import { get, set, useStore } from '../state/store'
import { Btn, Icon, ICONS } from './controls'
import { clock, keyText } from './deck'
import { Cover } from './cover'
import { addFolder, addMusic, canPickFolder } from './files'
import { useWin } from './windows'

const ask = (title: string, value: string, yes: string, run: (v: string) => void) => set({ dialog: { kind: 'prompt', title, value, yes, run } })

function Side({ wide }: { wide?: boolean }) {
  const view = useStore((s) => s.view)
  const tracks = useStore((s) => s.tracks)
  const lists = useStore((s) => s.playlists)
  const missing = tracks.filter((t) => t.source === 'missing').length
  const tags = useMemo(() => [...new Set(tracks.flatMap((t) => t.tags))].sort(), [tracks])
  const browsing = useStore((s) => s.browse === 'lists')
  const ref = view.kind === 'match' ? tracks.find((t) => t.id === view.id) : undefined
  const go = A.setView
  const item = (v: View, label: string, n: number, on: boolean) => (
    <button key={label + v.kind} className={on ? 'on' : ''} aria-current={on || undefined} onClick={() => go(v)}
      onDragOver={(e) => v.kind === 'playlist' && e.preventDefault()}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('text/x-track')
        if (v.kind !== 'playlist' || !id) return
        e.preventDefault()
        e.stopPropagation()
        const sel = get().selected
        addToPlaylist(v.id, sel.includes(id) ? sel : [id])
      }}>
      <span>{label}</span>
      <small>{n}</small>
    </button>
  )
  const plus = (
    <h3>
      Playlists
      <button className="icon" aria-label="New playlist" title="New playlist" onClick={() => ask('New playlist', '', 'Create playlist', (v) => go({ kind: 'playlist', id: createPlaylist(v).id }))}>
        <Icon d={ICONS.plus} size={14} />
      </button>
    </h3>
  )
  return (
    <nav className={`lib-side ${browsing ? 'browsing' : ''}`} aria-label="Library sections">
      {wide && plus}
      {item({ kind: 'all' }, 'All songs', tracks.length, view.kind === 'all')}
      {!wide && item({ kind: 'favorites' }, 'Favorites', tracks.filter((t) => t.favorite).length, view.kind === 'favorites')}
      {!wide && item({ kind: 'recent' }, 'Recently played', tracks.filter((t) => t.lastPlayed).length, view.kind === 'recent')}
      {ref && item(view, `Goes with ${ref.title}`, suggest(tracks, ref).length, true)}
      {missing > 0 && item({ kind: 'missing' }, 'Missing files', missing, view.kind === 'missing')}
      {!wide && plus}
      {lists.map((p) => item({ kind: 'playlist', id: p.id }, p.name, p.trackIds.length, view.kind === 'playlist' && view.id === p.id))}
      {tags.length > 0 && <h3>Tags</h3>}
      {tags.map((t) => item({ kind: 'tag', tag: t }, t, tracks.filter((x) => x.tags.includes(t)).length, view.kind === 'tag' && view.tag === t))}
    </nav>
  )
}

const COLUMNS: { key: SortKey; label: string; cls: string }[] = [
  { key: 'title', label: 'Title', cls: 'c-title' },
  { key: 'artist', label: 'Artist', cls: 'c-artist' },
  { key: 'album', label: 'Album', cls: 'c-album' },
  { key: 'bpm', label: 'BPM', cls: 'c-bpm' },
  { key: 'key', label: 'Key', cls: 'c-key' },
  { key: 'duration', label: 'Time', cls: 'c-time' },
]

/** Only the rows on screen exist in the page, so a library of thousands scrolls as easily as ten. */
export function Library({ rowHeight, wide }: { rowHeight: number; wide?: boolean }) {
  const s = useStore()
  const { tracks, playlists, view, search, sort, sortDir, selected } = s
  const list = useMemo(() => selectTracks(tracks, playlists, view, search, sort, sortDir), [tracks, playlists, view, search, sort, sortDir])
  const box = useRef<HTMLDivElement>(null)
  const win = useWin()
  const [scroll, setScroll] = useState({ top: 0, h: 400 })
  const [multi, setMulti] = useState(false)
  const sel = useMemo(() => new Set(selected), [selected])
  const link = s.settings.storage === 'link'
  const playlist = view.kind === 'playlist' ? playlists.find((p) => p.id === view.id) : undefined

  useEffect(() => {
    const el = box.current
    if (!el) return
    const f = () => setScroll({ top: el.scrollTop, h: el.clientHeight })
    f()
    el.addEventListener('scroll', f, { passive: true })
    const o = new win.ResizeObserver(f)
    o.observe(el)
    return () => {
      el.removeEventListener('scroll', f)
      o.disconnect()
    }
  }, [tracks.length > 0])

  // Keep the keyboard selection in view.
  const cur = selected[selected.length - 1]
  useEffect(() => {
    const el = box.current
    const i = list.findIndex((t) => t.id === cur)
    if (!el || i < 0) return
    if (i * rowHeight < el.scrollTop) el.scrollTop = i * rowHeight
    else if ((i + 1) * rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * rowHeight - el.clientHeight
  }, [cur])

  const click = (e: MouseEvent, t: Track) => {
    if (e.shiftKey && cur) {
      const [a, b] = [list.findIndex((x) => x.id === cur), list.findIndex((x) => x.id === t.id)].sort((x, y) => x - y)
      set({ selected: [...new Set([...selected, ...list.slice(a, b + 1).map((x) => x.id)])] })
    } else if (e.ctrlKey || e.metaKey || multi) set({ selected: sel.has(t.id) ? selected.filter((i) => i !== t.id) : [...selected, t.id] })
    else set({ selected: [t.id] })
  }
  const header = (k: SortKey) => set(sort === k ? { sortDir: sortDir === 1 ? -1 : 1 } : { sort: k, sortDir: 1 })

  const first = Math.max(0, Math.floor(scroll.top / rowHeight) - 4)
  const last = Math.min(list.length, Math.ceil((scroll.top + scroll.h) / rowHeight) + 4)
  const shift = (by: 1 | -1) => {
    if (!playlist || !cur) return
    const ids = playlist.trackIds.slice()
    const i = ids.indexOf(cur)
    if (i + by < 0 || i + by >= ids.length) return
    ;[ids[i], ids[i + by]] = [ids[i + by], ids[i]]
    savePlaylist({ ...playlist, trackIds: ids })
  }

  // The key of whatever is playing, so harmonically matching tracks can be marked.
  const lead = s.decks.find((d) => d.playing && d.track)
  const live = A.keyNow(lead?.track?.key, lead?.keyShift ?? 0)

  return (
    <div className="library">
      <Side wide={wide} />
      <div className="lib-main">
        <div className="lib-bar">
          <label className="search">
            <Icon d={ICONS.search} size={14} />
            <input id="search" type="search" placeholder="Search, or 120-126 for a tempo range" value={search} onChange={(e) => set({ search: e.target.value })} onKeyDown={(e) => {
              if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
            }} />
          </label>
          <button className="primary" onClick={() => void addMusic(link)}>{view.kind === 'missing' ? 'Reconnect files' : 'Add music'}</button>
          {selected.length > 0 ? (
            <>
              <span className="count">{selected.length} selected</span>
              <select aria-label="Add to playlist" value="" onChange={(e) => {
                const v = e.target.value
                const ids = get().selected
                if (v === '+') ask('New playlist', '', 'Create playlist', (n) => createPlaylist(n, ids))
                else if (v) addToPlaylist(v, ids)
              }}>
                <option value="">Add to playlist</option>
                {playlists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="+">New playlist...</option>
              </select>
              <button onClick={() => set({ dialog: { kind: 'edit', ids: selected } })}>Edit info</button>
              <button onClick={() => selected.forEach((id) => void analyzeTrack(id))}>Analyse again</button>
              {playlist && <button onClick={() => savePlaylist({ ...playlist, trackIds: playlist.trackIds.filter((i) => !sel.has(i)) })}>Remove from playlist</button>}
              {playlist && sort === 'order' && selected.length === 1 && (
                <>
                  <button className="icon" aria-label="Move up" onClick={() => shift(-1)}><Icon d={ICONS.up} size={14} /></button>
                  <button className="icon" aria-label="Move down" onClick={() => shift(1)}><Icon d={ICONS.down} size={14} /></button>
                </>
              )}
              <button onClick={() => set({ dialog: { kind: 'confirm', title: selected.length === 1 ? 'Delete this track?' : `Delete ${selected.length} tracks?`, body: 'This removes them from the library along with their cues, loops and beatgrids. The original files on your device are not touched.', yes: 'Delete', run: () => deleteTracks(selected) } })}>Delete</button>
            </>
          ) : (
            <>
              {canPickFolder() && <button onClick={() => void addFolder(link)}>Add folder</button>}
              {playlist && <button onClick={() => ask('Rename playlist', playlist.name, 'Rename', (v) => savePlaylist({ ...playlist, name: v }))}>Rename</button>}
              {playlist && <button onClick={() => set({ dialog: { kind: 'confirm', title: `Delete "${playlist.name}"?`, body: 'The playlist is removed. Its tracks stay in your library.', yes: 'Delete playlist', run: () => removePlaylist(playlist.id) } })}>Delete playlist</button>}
            </>
          )}
          <button className={multi ? 'on' : ''} aria-pressed={multi} onClick={() => { setMulti(!multi); if (multi) set({ selected: [] }) }}>Select</button>
          {s.importing && <span className="count">Adding {s.importing.done} of {s.importing.total}</span>}
          {!s.importing && tracks.some((t) => t.analysis === 'pending' && t.source !== 'missing') && <span className="count">Analysing {tracks.filter((t) => t.analysis === 'pending' && t.source !== 'missing').length}</span>}
        </div>
        {!tracks.length && s.libraryReady ? (
          <Welcome />
        ) : (
          <>
            <div className="lib-row lib-head" role="row">
              <span className="c-fav" />
              <span className="c-pre" />
              {wide && <span className="c-cover">Cover</span>}
              {COLUMNS.map((c) => (
                <button key={c.key} className={`${c.cls} ${sort === c.key ? 'on' : ''}`} onClick={() => header(c.key)} aria-label={`Sort by ${c.label}`}>
                  {wide && c.key === 'duration' ? 'Length' : c.label}
                  {sort === c.key && <Icon d={sortDir === 1 ? ICONS.up : ICONS.down} size={11} />}
                </button>
              ))}
              <span className="c-tags">Tags</span>
              <span className="c-fmt">Format</span>
              <span className="c-load">Load to</span>
            </div>
            <div className="lib-list" ref={box} role="listbox" aria-label="Tracks" aria-multiselectable>
              <div style={{ height: list.length * rowHeight, position: 'relative' }}>
                {list.slice(first, last).map((t, k) => (
                  <Row key={t.id} t={t} wide={wide} top={(first + k) * rowHeight} h={rowHeight} sel={sel.has(t.id)} onClick={click} match={live !== null && t.key !== null && keysCompatible(live, t.key)} />
                ))}
              </div>
              {!list.length && <p className="lib-none">{search ? `Nothing matches "${search}".` : view.kind === 'playlist' ? 'Empty playlist. Select tracks in All songs, then choose Add to playlist.' : view.kind === 'favorites' ? 'Tap the heart beside a track to keep it here.' : view.kind === 'match' ? 'No other song here is close enough in tempo.' : 'Nothing here yet.'}</p>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Row({ t, wide, top, h, sel, onClick, match }: { t: Track; wide?: boolean; top: number; h: number; sel: boolean; onClick: (e: MouseEvent, t: Track) => void; match: boolean }) {
  const style = useStore((s) => s.settings.keyStyle)
  const on = useStore((s) => (s.decks[0].track?.id === t.id ? 1 : 0) + (s.decks[1].track?.id === t.id ? 2 : 0))
  const pre = useStore((s) => s.preview?.id === t.id)
  return (
    <div className={`lib-row ${sel ? 'sel' : ''} ${t.source === 'missing' ? 'gone' : ''}`} role="option" aria-selected={sel} style={{ top, height: h }} draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/x-track', t.id)
        e.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={(e) => onClick(e, t)} onDoubleClick={() => void A.loadTrack(A.freeDeck(), t.id)}>
      <button className={`c-fav icon ${t.favorite ? 'on' : ''}`} aria-label={t.favorite ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={t.favorite} onClick={(e) => { e.stopPropagation(); updateTrack(t.id, { favorite: !t.favorite }) }}>
        <Icon d={ICONS.heart} size={14} fill={t.favorite} />
      </button>
      <button className={`c-pre icon ${pre ? 'on' : ''}`} aria-label={pre ? 'Stop preview' : `Preview ${t.title}`} title="Preview in headphones" onClick={(e) => { e.stopPropagation(); void A.togglePreview(t) }}>
        <Icon d={pre ? ICONS.stop : ICONS.phones} size={14} fill={pre} />
        {pre && <PreviewBar t={t} />}
      </button>
      {wide && <span className="c-cover"><Cover t={t} /></span>}
      <span className="c-title" title={t.path || t.fileName}>
        {on & 1 ? <b className="on-a">1</b> : null}
        {on & 2 ? <b className="on-b">2</b> : null}
        {t.title}
        {t.source === 'missing' && <em> file missing</em>}
        {t.analysis === 'failed' && <em title={t.error}> can't be read</em>}
      </span>
      <span className="c-artist">{t.artist}</span>
      <span className="c-album">{t.album}</span>
      <span className="c-bpm num">{t.bpm ? t.bpm.toFixed(1) : t.analysis === 'pending' && t.source !== 'missing' ? '...' : '--'}</span>
      <span className={`c-key num ${match ? 'match' : ''}`} title={t.key === null ? '' : `${keyName(t.key)}, ${openKey(t.key)}, ${camelot(t.key)}${match ? '. Mixes well with what is playing' : ''}`} style={wide && t.key !== null ? { color: keyColor(t.key) } : undefined}>{keyText(t.key, style) || '--'}</span>
      <span className="c-time num">{t.duration ? clock(t.duration) : '--'}</span>
      <span className="c-tags">{t.tags.join(', ')}</span>
      <span className="c-fmt">{t.format}</span>
      <span className="c-load">
        <Btn className="tiny" color="#f2a23a" label={`Load ${t.title} on deck 1`} onDown={() => void A.loadTrack(0, t.id)}>1</Btn>
        <Btn className="tiny" color="#4db2e6" label={`Load ${t.title} on deck 2`} onDown={() => void A.loadTrack(1, t.id)}>2</Btn>
      </span>
    </div>
  )
}

function PreviewBar({ t }: { t: Track }) {
  const [p, setP] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setP(engine.preview.position / (engine.preview.duration || t.duration || 1)), 200)
    return () => clearInterval(id)
  }, [t])
  return <i className="prebar" style={{ width: p * 100 + '%' }} />
}

function Welcome() {
  const link = useStore((s) => s.settings.storage === 'link')
  const busy = useStore((s) => s.importing !== null)
  return (
    <div className="welcome">
      <h2>Add some music to start</h2>
      <p>Pick songs from this device. They stay on it; nothing is uploaded.</p>
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => void addMusic(link)}>Add music</button>
        <button disabled={busy} onClick={() => void addPracticeTracks()}>Use practice tracks</button>
      </div>
      <p>
        New to DJing? The three built-in practice tracks are made to mix together. <button className="link" onClick={() => set({ dialog: { kind: 'help' } })}>See your first mix, step by step</button>
      </p>
    </div>
  )
}
