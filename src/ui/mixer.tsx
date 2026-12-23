import { useRef } from 'react'
import type { DeckId } from '../engine/dsp/deckbank'
import { eqLabel, faderGain, filterFreqs, fmtDb, trimDb } from '../engine/mixer'
import { fmtHz } from '../engine/dsp/fxdefs'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { useStore } from '../state/store'
import { Btn, Fader, Icon, ICONS, Knob } from './controls'
import { letter } from './deck'
import { useCanvas, useFrame } from './raf'
import { DECK_COLOR } from './wave'

const db = (p: number) => (p > 1e-5 ? 20 * Math.log10(p) : -100)
const FLOOR = -36
const TOP = 6

/** Segmented LED meter with peak hold and a clip light that stays on for a second and a half. */
export function Meter({ read, stereo }: { read: () => readonly number[]; stereo?: boolean }) {
  const { canvas, size } = useCanvas()
  const st = useRef({ v: [FLOOR, FLOOR], hold: [FLOOR, FLOOR], holdAt: [0, 0], clip: 0, t: 0, sig: '' })
  useFrame((now) => {
    const c = canvas.current
    const { w, h, dpr } = size.current
    if (!c || !w || !engine) return
    const s = st.current
    const dt = Math.min(0.1, (now - s.t) / 1000)
    s.t = now
    const raw = read()
    const p = stereo ? raw : [Math.max(raw[0], raw[1])]
    p.forEach((x, i) => {
      const v = Math.max(FLOOR, db(x))
      s.v[i] = Math.max(v, s.v[i] - 32 * dt)
      if (v >= s.hold[i] || now - s.holdAt[i] > 1200) {
        s.hold[i] = Math.max(v, s.v[i])
        s.holdAt[i] = now
      }
      if (x >= 1) s.clip = now
    })
    const n = Math.floor((h - 7 * dpr) / (4 * dpr))
    const clip = now - s.clip < 1500 && s.clip > 0
    const seg = (v: number) => Math.round(((v - FLOOR) / (TOP - FLOOR)) * n)
    const sig = p.map((_, i) => `${seg(s.v[i])},${seg(s.hold[i])}`).join('|') + clip + size.current.rev
    if (sig === s.sig) return
    s.sig = sig
    const g = c.getContext('2d')!
    g.clearRect(0, 0, w, h)
    g.fillStyle = clip ? '#ff3b2f' : '#35201e'
    g.fillRect(0, 0, w, 5 * dpr)
    const cw = stereo ? (w - 2 * dpr) / 2 : w
    p.forEach((_, i) => {
      const x = i * (cw + 2 * dpr)
      const lit = seg(s.v[i])
      const hold = seg(s.hold[i])
      for (let k = 0; k < n; k++) {
        const level = FLOOR + ((k + 0.5) / n) * (TOP - FLOOR)
        const on = k < lit || (k === hold - 1 && hold > 0)
        g.fillStyle = level > 0 ? (on ? '#ff5a3c' : '#2e1f1d') : level > -8 ? (on ? '#f0c23c' : '#2b281c') : on ? '#58b85f' : '#1c261e'
        g.fillRect(x, h - (k + 1) * 4 * dpr, cw, 3 * dpr)
      }
    })
  })
  return <canvas ref={canvas} className="meter" aria-hidden />
}

function Channel({ d }: { d: DeckId }) {
  const trim = useStore((s) => s.mixer.trim[d])
  const eq = useStore((s) => s.mixer.eq[d])
  const filter = useStore((s) => s.mixer.filter[d])
  const fader = useStore((s) => s.mixer.fader[d])
  const cue = useStore((s) => s.mixer.cue[d])
  const col = DECK_COLOR[d]
  const L = `channel ${letter(d)}`
  const filterText = (k: number) => {
    if (Math.abs(k) < 0.02) return 'Off'
    const f = filterFreqs(k, 22050)
    return k < 0 ? 'Below ' + fmtHz(f.lp) : 'Above ' + fmtHz(f.hp)
  }
  return (
    <div className="ch" data-deck={d}>
      <div className="ch-knobs">
        <Knob label="Gain" name={`Gain, ${L}`} value={trim} color={col} format={(v) => fmtDb(trimDb(v))} hint="Level going into the mixer. Aim for the meter just touching yellow." onChange={(v) => A.setTrim(d, v)} />
        {(['High', 'Mid', 'Low'] as const).map((n, i) => (
          <Knob key={n} label={n} name={`${n} EQ, ${L}`} value={eq[2 - i]} color={col} format={eqLabel} hint={`${n} frequencies. Fully left removes them. Double-tap to reset.`} onChange={(v) => A.setEq(d, 2 - i, v)} />
        ))}
        <Knob label="Filter" name={`Filter, ${L}`} value={filter} color={col} format={filterText} hint="Left removes highs, right removes lows, centre is off" onChange={(v) => A.setFilter(d, v)} />
      </div>
      <div className="ch-fader">
        <Btn className="pfl" lit={cue} color="#f2a23a" label={`Headphone cue, ${L}`} hint="Send this deck to the headphones" onDown={() => A.togglePfl(d)}>
          <Icon d={ICONS.phones} size={15} />
        </Btn>
        <div className="ch-run">
          <Meter read={() => engine.levels.ch[d]} />
          <Fader value={fader} name={`Volume, ${L}`} color={col} format={(v) => Math.round(v * 100) + '%'} onChange={(v) => A.setFader(d, v)} hint="Channel volume" />
        </div>
      </div>
    </div>
  )
}

export function Mixer() {
  const m = useStore((s) => s.mixer)
  const output = useStore((s) => s.settings.output)
  const lim = useRef<HTMLElement>(null)
  useFrame(() => {
    if (lim.current && engine) lim.current.classList.toggle('on', engine.levels.reduction < 0.98)
  })
  const vol = (v: number) => (v <= 0 ? 'Off' : fmtDb(20 * Math.log10(faderGain(v))))
  return (
    <section className="mixer" aria-label="Mixer">
      <div className="mx-top">
        <Channel d={0} />
        <div className="mx-mid">
          <Knob label="Master" value={m.master} min={0} max={1} reset={0.85} format={vol} hint="Room volume. Recordings are not affected." onChange={(master) => A.patchMixer({ master })} />
          <div className="mx-meter">
            <Meter stereo read={() => engine.levels.master} />
            <span className="limit" title="Lights when the limiter is holding back peaks. If it stays on, lower the gain knobs.">
              <i ref={lim} /> Limit
            </span>
          </div>
          <Knob label="Phones" name="Headphone volume" value={m.phones} min={0} max={1} reset={0.7} format={vol} hint="Headphone volume" onChange={(phones) => A.patchMixer({ phones })} />
          <Knob label="Cue / Mix" name="Headphone blend" value={m.cueMix} min={0} max={1} reset={0} format={(v) => (v < 0.02 ? 'Cue' : v > 0.98 ? 'Mix' : Math.round(v * 100) + '% mix')} hint="What the headphones play: cued decks, the master mix, or a blend" onChange={(cueMix) => A.patchMixer({ cueMix })} />
          {output === 'single' && (
            <Btn className="tiny mon" lit={m.monitor === 'cue'} color="#f2a23a" hint="One output is in use, so this switches what everyone hears between the mix and the cued decks. Recording always gets the mix." onDown={() => A.patchMixer({ monitor: m.monitor === 'cue' ? 'master' : 'cue' })}>
              {m.monitor === 'cue' ? 'Hearing cue' : 'Hearing mix'}
            </Btn>
          )}
        </div>
        <Channel d={1} />
      </div>
      <Crossfader />
    </section>
  )
}

export function Crossfader() {
  const xf = useStore((s) => s.mixer.xf)
  const curve = useStore((s) => s.mixer.curve)
  return (
    <div className="xf">
      <b style={{ color: DECK_COLOR[0] }}>1</b>
      <Fader axis="x" min={-1} max={1} reset={0} detent={0} value={xf} name="Crossfader" onChange={A.setXf} hint="Blend between the decks. Double-tap to centre." format={(v) => (v === 0 ? 'Centre' : Math.round(Math.abs(v) * 100) + '% deck ' + (v < 0 ? 1 : 2))} />
      <b style={{ color: DECK_COLOR[1] }}>2</b>
      <Knob label="Curve" name="Crossfader curve" value={curve} min={0} max={1} reset={0.4} size={26} format={(v) => (v < 0.25 ? 'Smooth' : v > 0.8 ? 'Scratch' : 'Medium')} hint="Left: long smooth blends. Right: sharp cuts for scratching." onChange={(c) => A.patchMixer({ curve: c })} />
    </div>
  )
}
