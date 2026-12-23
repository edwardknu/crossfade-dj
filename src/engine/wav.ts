/** 44-byte header for 16-bit PCM WAV. */
export function wavHeader(dataBytes: number, sampleRate: number, channels = 2): ArrayBuffer {
  const h = new DataView(new ArrayBuffer(44))
  const s = (o: number, t: string) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF')
  h.setUint32(4, Math.min(0xffffffff, 36 + dataBytes), true)
  s(8, 'WAVEfmt ')
  h.setUint32(16, 16, true)
  h.setUint16(20, 1, true)
  h.setUint16(22, channels, true)
  h.setUint32(24, sampleRate, true)
  h.setUint32(28, sampleRate * channels * 2, true)
  h.setUint16(32, channels * 2, true)
  h.setUint16(34, 16, true)
  s(36, 'data')
  h.setUint32(40, Math.min(0xffffffff, dataBytes), true)
  return h.buffer as ArrayBuffer
}

export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const n = channels[0].length
  const d = new Int16Array(n * channels.length)
  for (let c = 0; c < channels.length; c++)
    for (let i = 0; i < n; i++) d[i * channels.length + c] = Math.max(-32768, Math.min(32767, Math.round(channels[c][i] * 32767)))
  return new Blob([wavHeader(d.byteLength, sampleRate, channels.length), d], { type: 'audio/wav' })
}
