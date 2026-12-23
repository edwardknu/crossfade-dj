import { describe } from 'vitest'
import { checkSongs, songs } from './songs'

describe('track analysis on songs of known tempo and key, set 1', () => checkSongs(songs.filter((_, i) => i % 4 === 0)))
