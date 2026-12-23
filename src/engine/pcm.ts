const SLICE = 1 << 16
const BUDGET_MS = 12

/**
 * Run `work` over 0..n in slices, letting the browser draw and handle touches whenever a frame's
 * worth of time has gone. Doing a whole song at once would freeze the controls mid-mix; pausing
 * after every slice would make loading crawl on a busy screen.
 */
async function inSlices(n: number, work: (from: number, to: number) => void) {
  let since = performance.now()
  for (let o = 0; o < n; o += SLICE) {
    work(o, Math.min(n, o + SLICE))
    if (performance.now() - since > BUDGET_MS) {
      await new Promise<void>((r) => setTimeout(r))
      since = performance.now()
    }
  }
}

const sides = (b: AudioBuffer) => Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c))

/** Decoded audio as compact 16-bit samples for the deck player. */
export async function packPcm(buffer: AudioBuffer): Promise<{ channels: Int16Array[]; gain: number }> {
  const src = sides(buffer)
  let peak = 0
  await inSlices(buffer.length, (a, b) => {
    for (const s of src)
      for (let i = a; i < b; i++) {
        const v = s[i] < 0 ? -s[i] : s[i]
        if (v > peak) peak = v
      }
  })
  const gain = Math.max(1, peak) // decoded MP3s can exceed full scale; keep the peaks
  const k = 32767 / gain
  const channels = src.map((s) => new Int16Array(s.length))
  await inSlices(buffer.length, (a, b) => {
    src.forEach((s, c) => {
      const out = channels[c]
      for (let i = a; i < b; i++) out[i] = Math.round(s[i] * k)
    })
  })
  return { channels, gain }
}

/** Both channels averaged, for analysis. */
export async function mixToMono(buffer: AudioBuffer): Promise<Float32Array<ArrayBuffer>> {
  const src = sides(buffer)
  const mono = new Float32Array(buffer.length)
  await inSlices(buffer.length, (a, b) => {
    for (const s of src) for (let i = a; i < b; i++) mono[i] += s[i] / src.length
  })
  return mono
}
