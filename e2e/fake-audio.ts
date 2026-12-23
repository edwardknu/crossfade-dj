import type { Page } from '@playwright/test'

/**
 * Playwright's WebKit build for Windows has no Web Audio at all. For checks of layout, storage and
 * touch only, this stands in with silent objects. No test that judges sound may use it.
 */
export const fakeAudio = (page: Page) => page.addInitScript(() => {
  if ('AudioContext' in window) return
  class Param { value = 0; setTargetAtTime() { return this } setValueAtTime() { return this } linearRampToValueAtTime() { return this } cancelScheduledValues() { return this } exponentialRampToValueAtTime() { return this } }
  const node = (): any => {
    const params: Record<string, unknown> = {}
    const t = Object.assign(new EventTarget(), {
      connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {}, close() {},
      port: { postMessage() {}, onmessage: null, addEventListener() {}, start() {}, close() {} }, stream: typeof MediaStream === 'undefined' ? {} : new MediaStream(),
    }) as any
    return new Proxy(t, {
      get: (o, k) => (k in o ? (typeof o[k] === 'function' ? o[k].bind(o) : o[k]) : typeof k === 'string' && k !== 'then' ? (params[k] ??= new Param()) : undefined),
      set: (o, k, v) => ((o[k] = v), true),
    })
  }
  const NodeClass = class { constructor() { return node() } }
  const Ctx = class extends EventTarget {
    state = 'running'; sampleRate = 44100; currentTime = 0; baseLatency = 0.005; outputLatency = 0.01
    destination = Object.assign(node(), { maxChannelCount: 2, channelCount: 2 })
    audioWorklet = { addModule: async () => {} }
    async resume() {} async suspend() {} async close() {}
    async decodeAudioData(b: ArrayBuffer) {
      const s = new Int16Array(b.slice(44)), n = s.length >> 1
      const ch = [0, 1].map((c) => Float32Array.from({ length: n }, (_, i) => s[i * 2 + c] / 32768))
      return { sampleRate: 44100, length: n, numberOfChannels: 2, duration: n / 44100, getChannelData: (c: number) => ch[c], copyFromChannel: (d: Float32Array, c: number) => d.set(ch[c].subarray(0, d.length)) }
    }
  }
  for (const k of ['createGain', 'createBiquadFilter', 'createAnalyser', 'createChannelSplitter', 'createChannelMerger', 'createDelay', 'createBufferSource', 'createMediaElementSource', 'createMediaStreamDestination', 'createStereoPanner', 'createDynamicsCompressor', 'createConstantSource', 'createWaveShaper']) (Ctx.prototype as any)[k] = node
  Object.assign(window, { AudioContext: Ctx, OfflineAudioContext: Ctx })
  for (const k of ['AudioWorkletNode', 'GainNode', 'BiquadFilterNode', 'AnalyserNode', 'ChannelSplitterNode', 'ChannelMergerNode', 'DelayNode', 'AudioBufferSourceNode', 'MediaElementAudioSourceNode', 'MediaStreamAudioDestinationNode', 'ConstantSourceNode', 'StereoPannerNode', 'WaveShaperNode']) (window as any)[k] = NodeClass
})
