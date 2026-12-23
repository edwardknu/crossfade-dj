/**
 * Where master and headphones physically go. Each mode is a real signal path; nothing pretends to be a
 * separate headphone feed when the device only has one stereo output.
 */
export type OutputMode = 'single' | 'split' | 'multi' | 'device'

export interface OutputSupport {
  /** destination offers 4+ channels (DJ controller or USB interface selected as the system output) */
  multi: boolean
  channels: number
  /** the browser can send a second stream to a chosen device */
  device: boolean
}

type SinkAudio = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }

export const probeOutputs = (ctx: AudioContext): OutputSupport => ({
  channels: ctx.destination.maxChannelCount,
  multi: ctx.destination.maxChannelCount >= 4,
  device: typeof (HTMLMediaElement.prototype as SinkAudio).setSinkId === 'function',
})

export class OutputRouter {
  mode: OutputMode = 'single'
  monitor: 'master' | 'cue' = 'master'
  deviceId = ''
  private teardown: () => void = () => {}
  private masterDirect: GainNode
  private cueDirect: GainNode
  private previewDirect: GainNode

  constructor(
    private ctx: AudioContext,
    private master: AudioNode,
    private phones: AudioNode,
    preview: AudioNode,
  ) {
    this.masterDirect = ctx.createGain()
    this.cueDirect = ctx.createGain()
    this.previewDirect = ctx.createGain()
    master.connect(this.masterDirect)
    phones.connect(this.cueDirect)
    preview.connect(this.previewDirect)
  }

  /** Returns an error message if the requested mode could not start; the router is then in single mode. */
  async apply(mode: OutputMode, deviceId = this.deviceId): Promise<string | null> {
    const { ctx } = this
    this.teardown()
    this.teardown = () => {}
    this.mode = mode
    this.deviceId = deviceId
    const dest = ctx.destination
    const nodes: AudioNode[] = []
    const mono = (src: AudioNode) => {
      const g = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
      src.connect(g)
      nodes.push(g)
      return g
    }
    const off = (src: AudioNode, to: AudioNode) => {
      try {
        src.disconnect(to)
      } catch {
        /* already disconnected */
      }
    }

    if (mode === 'multi' && dest.maxChannelCount < 4) {
      await this.apply('single')
      return `This output has ${dest.maxChannelCount} channels. Four are needed for separate headphones: connect a DJ controller or USB interface and choose it as the system's sound output.`
    }
    if (mode !== 'multi' && dest.channelCount !== Math.min(2, dest.maxChannelCount)) {
      dest.channelCount = Math.min(2, dest.maxChannelCount)
      dest.channelInterpretation = 'speakers'
    }

    if (mode === 'single') {
      for (const n of [this.masterDirect, this.cueDirect, this.previewDirect]) n.connect(dest)
      this.teardown = () => [this.masterDirect, this.cueDirect, this.previewDirect].forEach((n) => off(n, dest))
      this.setMonitor(this.monitor)
    } else if (mode === 'split') {
      const merge = ctx.createChannelMerger(2)
      const m = mono(this.master)
      const p = mono(this.phones)
      m.connect(merge, 0, 0)
      p.connect(merge, 0, 1)
      merge.connect(dest)
      this.teardown = () => {
        off(this.master, m)
        off(this.phones, p)
        merge.disconnect()
      }
    } else if (mode === 'multi') {
      dest.channelCount = 4
      dest.channelCountMode = 'explicit'
      dest.channelInterpretation = 'discrete'
      const merge = ctx.createChannelMerger(4)
      const sm = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
      const sp = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
      this.master.connect(sm)
      this.phones.connect(sp)
      sm.connect(merge, 0, 0)
      sm.connect(merge, 1, 1)
      sp.connect(merge, 0, 2)
      sp.connect(merge, 1, 3)
      merge.connect(dest)
      this.teardown = () => {
        off(this.master, sm)
        off(this.phones, sp)
        merge.disconnect()
      }
    } else {
      const stream = ctx.createMediaStreamDestination()
      const el = new Audio() as SinkAudio
      this.master.connect(dest)
      this.phones.connect(stream)
      el.srcObject = stream.stream
      this.teardown = () => {
        off(this.master, dest)
        off(this.phones, stream)
        el.pause()
        el.srcObject = null
      }
      try {
        if (!el.setSinkId) throw new Error('This browser cannot choose a second output device.')
        if (!deviceId) throw new Error('Choose which device your headphones are on.')
        await el.setSinkId(deviceId)
        await el.play()
      } catch (e) {
        await this.apply('single')
        return `Headphone device not started. ${(e as Error).message}`
      }
    }
    return null
  }

  /** In single-output mode, choose what the one output plays. Recording always gets the master. */
  setMonitor(m: 'master' | 'cue') {
    this.monitor = m
    const t = this.ctx.currentTime
    this.masterDirect.gain.setTargetAtTime(m === 'master' ? 1 : 0, t, 0.01)
    this.cueDirect.gain.setTargetAtTime(m === 'cue' ? 1 : 0, t, 0.01)
    this.previewDirect.gain.setTargetAtTime(m === 'master' ? 1 : 0, t, 0.01)
  }
}

/** Lists audio outputs. Labels need microphone permission in most browsers, hence `unlock`. */
export async function listOutputs(unlock = false): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  if (unlock) {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true })
    s.getTracks().forEach((t) => t.stop())
  }
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId)
}
