/**
 * Auditions a library track on the headphone bus. It streams from the file through a media element, so it
 * starts at once and never touches either deck.
 */
export class Preview {
  private el = new Audio()
  private url = ''
  readonly out: GainNode
  onChange: () => void = () => {}

  constructor(ctx: AudioContext) {
    this.out = ctx.createGain()
    this.el.preload = 'auto'
    ctx.createMediaElementSource(this.el).connect(this.out)
    for (const ev of ['ended', 'pause', 'play', 'error'] as const) this.el.addEventListener(ev, () => this.onChange())
  }
  get playing() {
    return !this.el.paused && !this.el.ended
  }
  get position() {
    return this.el.currentTime
  }
  get duration() {
    return this.el.duration || 0
  }
  async play(file: Blob, from = 0) {
    this.release()
    this.url = URL.createObjectURL(file)
    this.el.src = this.url
    this.el.currentTime = from
    await this.el.play()
  }
  seek(t: number) {
    this.el.currentTime = t
  }
  stop() {
    this.el.pause()
    this.release()
    this.onChange()
  }
  private release() {
    if (!this.url) return
    this.el.removeAttribute('src')
    this.el.load()
    URL.revokeObjectURL(this.url)
    this.url = ''
  }
}
