import { memo, useEffect, useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { clamp } from '../engine/mixer'

// ---- button ------------------------------------------------------------------------------------

interface BtnProps {
  children: ReactNode
  onDown?: () => void
  onUp?: () => void
  /** right-click on desktop */
  onAlt?: () => void
  lit?: boolean
  color?: string
  hint?: string
  label?: string
  className?: string
  disabled?: boolean
  style?: CSSProperties
  /** leave out the standard look; the board draws its own */
  bare?: boolean
}

/** Hardware-style button: acts on press, not release, and each finger on a touchscreen works separately. */
export const Btn = memo(function Btn({ children, onDown, onUp, onAlt, lit, color, hint, label, className = '', disabled, style, bare }: BtnProps) {
  const pid = useRef<number | null>(null)
  const end = (e: PointerEvent) => {
    if (pid.current !== e.pointerId) return
    pid.current = null
    onUp?.()
  }
  return (
    <button
      type="button"
      className={`${bare ? '' : 'btn'} ${lit ? 'lit' : ''} ${className}`}
      title={hint}
      aria-label={label}
      aria-pressed={lit}
      disabled={disabled}
      style={color ? ({ ...style, '--lit': color } as CSSProperties) : style}
      onPointerDown={(e) => {
        if (e.button !== 0 || pid.current !== null) return
        e.preventDefault()
        pid.current = e.pointerId
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* synthetic events */
        }
        onDown?.()
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(e) => {
        e.preventDefault()
        onAlt?.()
      }}
      // Keyboard and assistive-technology activation arrives as a click with no pointer detail.
      onClick={(e) => {
        if (e.detail === 0) {
          onDown?.()
          onUp?.()
        }
      }}
    >
      {children}
    </button>
  )
})

// ---- shared drag logic for knobs and faders ----------------------------------------------------

interface DragOpts {
  value: number
  min: number
  max: number
  onChange: (v: number) => void
  reset?: number
  /** pixels of travel for the whole range */
  travel: () => number
  axis: 'x' | 'y'
  /** a knob: a finger can't grip it, so on a touchscreen swiping right turns it up and left turns it down */
  turn?: boolean
  invert?: boolean
  detent?: number
  onGrab?: (held: boolean) => void
}

export function useDrag(o: DragOpts) {
  const opts = useRef(o)
  opts.current = o
  const drag = useRef<{ id: number; from: number; at: number; v: number; axis: 'x' | 'y' } | null>(null)
  const lastTap = useRef(-Infinity)
  const el = useRef<HTMLDivElement>(null)

  const put = (v: number) => {
    const { min, max, detent, onChange, value } = opts.current
    let n = clamp(v, min, max)
    if (detent !== undefined && Math.abs(n - detent) < (max - min) * 0.018) n = detent
    if (n !== value) onChange(n)
  }

  useEffect(() => {
    // React attaches wheel listeners as passive, which can't stop the page from scrolling.
    const node = el.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const { value, min, max, invert } = opts.current
      const step = ((max - min) / (e.shiftKey ? 400 : 60)) * Math.sign(e.deltaY || e.deltaX)
      put(value - step * (invert ? -1 : 1))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [])

  return {
    ref: el,
    tabIndex: 0,
    role: 'slider' as const,
    'aria-valuemin': o.min,
    'aria-valuemax': o.max,
    'aria-valuenow': Math.round(o.value * 1000) / 1000,
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || drag.current) return
      e.preventDefault()
      const now = performance.now()
      const { reset, value, onChange, turn } = opts.current
      const axis = turn && e.pointerType === 'touch' ? 'x' : opts.current.axis
      if (reset !== undefined && now - lastTap.current < 300) {
        lastTap.current = -Infinity
        onChange(reset)
        return
      }
      lastTap.current = now
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        /* synthetic events */
      }
      const at = axis === 'x' ? e.clientX : e.clientY
      drag.current = { id: e.pointerId, from: at, at, v: value, axis }
      opts.current.onGrab?.(true)
    },
    onPointerMove: (e: PointerEvent) => {
      const g = drag.current
      if (!g || g.id !== e.pointerId) return
      const { travel, min, max, invert } = opts.current
      const { axis } = g
      const p = axis === 'x' ? e.clientX : e.clientY
      const d = (axis === 'x' ? p - g.at : g.at - p) * (invert ? -1 : 1)
      // A nudge is not a tap, however small its steps are.
      if (Math.abs(p - g.from) > 3) lastTap.current = -Infinity
      g.at = p
      g.v = clamp(g.v + (d / travel()) * (max - min) * (e.shiftKey ? 0.15 : 1), min, max)
      put(g.v)
    },
    onPointerUp: (e: PointerEvent) => {
      if (drag.current?.id !== e.pointerId) return
      drag.current = null
      opts.current.onGrab?.(false)
    },
    onPointerCancel: (e: PointerEvent) => {
      if (drag.current?.id !== e.pointerId) return
      drag.current = null
      opts.current.onGrab?.(false)
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const { value, min, max, reset, onChange, invert } = opts.current
      const up = e.key === 'ArrowUp' || e.key === 'ArrowRight'
      const down = e.key === 'ArrowDown' || e.key === 'ArrowLeft'
      if (up || down) put(value + ((max - min) / 40) * (up ? 1 : -1) * (invert && (e.key === 'ArrowUp' || e.key === 'ArrowDown') ? -1 : 1))
      else if (e.key === 'Home' && reset !== undefined) onChange(reset)
      else return
      e.preventDefault()
      e.stopPropagation()
    },
  }
}

// ---- knob --------------------------------------------------------------------------------------

interface KnobProps {
  value: number
  onChange: (v: number) => void
  label: string
  /** spoken name when the printed label is not enough on its own */
  name?: string
  min?: number
  max?: number
  reset?: number
  format?: (v: number) => string
  hint?: string
  color?: string
  size?: number
}

const polar = (a: number, r: number) => [50 + r * Math.sin(a), 50 - r * Math.cos(a)]
const arc = (from: number, to: number, r: number) => {
  const [a, b] = from < to ? [from, to] : [to, from]
  const [x1, y1] = polar(a, r)
  const [x2, y2] = polar(b, r)
  return `M${x1} ${y1}A${r} ${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${x2} ${y2}`
}
const SWEEP = (135 * Math.PI) / 180

export const Knob = memo(function Knob({ value, onChange, label, name, min = -1, max = 1, reset = 0, format, hint, color = 'var(--ink)', size }: KnobProps) {
  const bipolar = min < 0 && max > 0
  const drag = useDrag({ value, min, max, onChange, reset, travel: () => 170, axis: 'y', turn: true, detent: bipolar ? 0 : undefined })
  const ang = (v: number) => ((v - min) / (max - min)) * 2 * SWEEP - SWEEP
  const a = ang(value)
  const from = bipolar ? 0 : -SWEEP
  const text = format ? format(value) : ''
  return (
    <div className="knob" title={hint} style={size ? ({ '--knob': size + 'px' } as CSSProperties) : undefined}>
      <div className="knob-dial" {...drag} aria-label={name ?? label} aria-valuetext={text || undefined}>
        <svg viewBox="0 0 100 100" aria-hidden>
          <path d={arc(-SWEEP, SWEEP, 45)} className="knob-track" />
          {Math.abs(a - from) > 0.02 && <path d={arc(from, a, 45)} className="knob-arc" style={{ stroke: color }} />}
        </svg>
        <div className="knob-cap" style={{ transform: `rotate(${a}rad)` }} />
        {text && <output className="knob-val">{text}</output>}
      </div>
      <span className="knob-label">{label}</span>
    </div>
  )
})

// ---- fader -------------------------------------------------------------------------------------

interface FaderProps {
  value: number
  onChange: (v: number) => void
  name: string
  min?: number
  max?: number
  reset?: number
  axis?: 'x' | 'y'
  invert?: boolean
  detent?: number
  format?: (v: number) => string
  hint?: string
  color?: string
  ticks?: number
  className?: string
}

export const Fader = memo(function Fader({ value, onChange, name, min = 0, max = 1, reset, axis = 'y', invert, detent, format, hint, color, ticks = 11, className = '' }: FaderProps) {
  const track = useRef<HTMLDivElement>(null)
  const drag = useDrag({
    value, min, max, onChange, reset, axis, invert, detent,
    travel: () => {
      const r = track.current!.getBoundingClientRect()
      return Math.max(40, axis === 'x' ? r.width : r.height)
    },
  })
  const f = (value - min) / (max - min)
  const p = (axis === 'y' ? (invert ? f : 1 - f) : f) * 100
  return (
    <div className={`fader fader-${axis} ${className}`} {...drag} title={hint} aria-label={name} aria-orientation={axis === 'y' ? 'vertical' : 'horizontal'} aria-valuetext={format?.(value)}>
      <div className="fader-run" ref={track}>
        <div className="fader-ticks" aria-hidden>
          {Array.from({ length: ticks }, (_, i) => (
            <i key={i} className={i === (ticks - 1) / 2 ? 'mid' : ''} />
          ))}
        </div>
        <div className="fader-slot" />
        <div className="fader-cap" style={{ [axis === 'y' ? 'top' : 'left']: p + '%', '--mark': color ?? 'var(--ink)' } as CSSProperties} />
      </div>
    </div>
  )
})

// ---- segmented choice --------------------------------------------------------------------------

export function Choice<T extends string | number>({ value, options, onChange, name, className = '' }: { value: T; options: { v: T; label: string; hint?: string }[]; onChange: (v: T) => void; name: string; className?: string }) {
  return (
    <div className={`choice ${className}`} role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={o.v === value} className={o.v === value ? 'on' : ''} title={o.hint} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Icon({ d, size = 16, fill }: { d: string; size?: number; fill?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}
export const ICONS = {
  play: 'M7 4.5v15l12.5-7.5z', pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', stop: 'M6 6h12v12H6z', eject: 'M12 5l7 9H5zM5 17h14v2.500H5z',
  phones: 'M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
  heart: 'M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1.500-2-3.500-2.400.8a7 7 0 0 0-1.700-1L14.500 4h-5l-.4 2.800a7 7 0 0 0-1.700 1L5 7 3 10.500 5 12l-2 1.500L5 17l2.400-.8a7 7 0 0 0 1.700 1l.4 2.800h5l.4-2.800a7 7 0 0 0 1.700-1L19 17l2-3.500z',
  help: 'M9 9a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.400M12 18h.01', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6L6 18',
  left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', save: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  pencil: 'M4 20l1-4L16 5l3 3L8 19z',
}
