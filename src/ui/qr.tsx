import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/** A QR code, drawn dark on light with the margin that cameras need. */
export function Qr({ text }: { text: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, 'M')
    q.addData(text)
    q.make()
    const n = q.getModuleCount()
    let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`
    return { d, n: n + 8 }
  }, [text])
  return <svg className="qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR code for your iPad or phone camera" shapeRendering="crispEdges"><rect width={n} height={n} fill="#fff" /><path d={d} fill="#000" /></svg>
}
