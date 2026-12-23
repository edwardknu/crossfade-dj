/** Constant-tempo beatgrid. `anchor` is the time in seconds of any downbeat (bar line). */
export interface Grid {
  bpm: number
  anchor: number
}

export const BEATS_PER_BAR = 4

export const beatLength = (g: Grid) => 60 / g.bpm
export const beatAt = (g: Grid, t: number) => ((t - g.anchor) * g.bpm) / 60
export const timeOfBeat = (g: Grid, beat: number) => g.anchor + (beat * 60) / g.bpm

/** Wrap to [-0.5, 0.5). */
export const wrapHalf = (x: number) => x - Math.floor(x + 0.5)

/** Nearest multiple of `div` beats. */
export const snapNearest = (g: Grid, t: number, div = 1) => timeOfBeat(g, Math.round(beatAt(g, t) / div) * div)
/** Last multiple of `div` beats at or before `t` (with a hair of tolerance for rounding). */
export const snapFloor = (g: Grid, t: number, div = 1) => timeOfBeat(g, Math.floor(beatAt(g, t) / div + 1e-4) * div)

/**
 * Jump destination that lands near `dest` while keeping the current position inside the beat.
 * This is what lets a hot cue be hit slightly early or late without knocking a mix out of time.
 */
export function phaseKeepingTarget(g: Grid, from: number, dest: number): number {
  const d = wrapHalf(beatAt(g, from) - beatAt(g, dest))
  return dest + d * beatLength(g)
}

/**
 * Half/double-time aware tempo match. Returns how many follower beats pass per leader beat (0.5, 1 or 2)
 * chosen so the follower needs the smallest speed change, and the follower tempo ratio that results.
 */
export function matchTempo(leaderBpm: number, followerBpm: number): { factor: number; tempo: number } {
  let best = { factor: 1, tempo: leaderBpm / followerBpm }
  for (const factor of [0.5, 2]) {
    const tempo = (leaderBpm * factor) / followerBpm
    if (Math.abs(Math.log(tempo)) < Math.abs(Math.log(best.tempo)) - 1e-9) best = { factor, tempo }
  }
  return best
}

/**
 * How far the follower is behind (+) or ahead (-) of the leader, in follower beats.
 * `every` = 1 aligns beats, 4 aligns bars.
 */
export function phaseError(leaderBeat: number, followerBeat: number, factor: number, every = 1): number {
  if (factor < 1) return (wrapHalf((leaderBeat - followerBeat / factor) / every) * every) * factor
  return wrapHalf((leaderBeat * factor - followerBeat) / every) * every
}
