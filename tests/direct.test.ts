import { expect, it } from 'vitest'
import { joiner, pieces, secrets } from '../src/link/direct'

it('cuts long messages into pieces and puts them back together', () => {
  for (const n of [0, 1, 15_999, 16_000, 16_001, 100_000]) {
    const text = 'é+='.repeat(n).slice(0, n)
    const parts = pieces(text)
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(16_001)
    const got: string[] = []
    const take = joiner((t) => got.push(t))
    for (const p of parts) { take(p); take('.') } // pings in between don't matter
    expect(got).toEqual([text])
  }
})

it('only the same code can read a note', async () => {
  const a = await secrets('ABCDEFGH23456789'), b = await secrets('ABCDEFGH23456789'), other = await secrets('ABCDEFGH2345678A')
  const locked = await a.lock({ t: 'offer', sdp: 'secret address' })
  expect(atob(locked)).not.toContain('secret')
  expect(await b.unlock(locked)).toEqual({ t: 'offer', sdp: 'secret address' })
  expect(await other.unlock(locked)).toBeNull()
  expect(await b.unlock('rubbish')).toBeNull()
  expect(a.topic).toBe(b.topic)
  expect(a.topic).not.toBe(other.topic)
})
