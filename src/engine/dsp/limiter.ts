/** Look-ahead peak limiter: transparent below the ceiling, and nothing gets past it. */
export class Limiter {
  private look: number
  private dl: Float32Array
  private dr: Float32Array
  private need: Float32Array
  private held: Float32Array
  private i = 0
  private sum: number
  private env = 1
  private rel: number
  reduction = 1
  constructor(sr: number, private ceiling = 0.966) {
    this.look = Math.round(sr * 0.0015)
    this.dl = new Float32Array(this.look)
    this.dr = new Float32Array(this.look)
    this.need = new Float32Array(this.look).fill(1)
    this.held = new Float32Array(this.look).fill(1)
    this.sum = this.look
    this.rel = 1 - Math.exp(-1 / (0.12 * sr))
  }
  process(L: Float32Array, R: Float32Array, n: number) {
    const { look, dl, dr, need, held, ceiling } = this
    let low = 1
    for (let s = 0; s < n; s++) {
      const p = Math.max(Math.abs(L[s]), Math.abs(R[s]))
      const i = this.i
      need[i] = p > ceiling ? ceiling / p : 1
      // The gain every sample still in the window needs, released slowly...
      let m = 1
      for (let j = 0; j < look; j++) if (need[j] < m) m = need[j]
      this.env = m < this.env ? m : this.env + (m - this.env) * this.rel
      if (this.env > m) this.env = m
      // ...then averaged over the same window so gain changes never click.
      this.sum += this.env - held[i]
      held[i] = this.env
      const g = Math.min(1, this.sum / look)
      const l = dl[i]
      const r = dr[i]
      dl[i] = L[s]
      dr[i] = R[s]
      L[s] = Math.max(-1, Math.min(1, l * g))
      R[s] = Math.max(-1, Math.min(1, r * g))
      if (g < low) low = g
      this.i = i + 1 >= look ? 0 : i + 1
    }
    this.reduction = low
  }
}
