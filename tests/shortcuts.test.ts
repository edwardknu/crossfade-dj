import { describe, expect, it } from 'vitest'
import { ACTIONS, actionFor, chord, defaultBindings, isTyping, keyLabel, rebind } from '../src/input/shortcuts'

const key = (code: string, more = {}) => ({ code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...more })
describe('shortcuts', () => {
  it('has no two actions on the same key, and no duplicate ids', () => {
    const keys = ACTIONS.flatMap((a) => a.keys)
    expect(new Set(keys).size).toBe(keys.length)
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length)
  })
  it('leaves browser shortcuts alone', () => {
    expect(chord(key('KeyR', { ctrlKey: true }))).toBeNull()
    expect(chord(key('KeyR', { metaKey: true }))).toBeNull()
    expect(chord(key('ShiftLeft', { shiftKey: true }))).toBeNull()
    expect(chord(key('KeyR', { shiftKey: true }))).toBe('Shift+KeyR')
  })
  it('rebinding takes the key from its old owner', () => {
    const r = rebind(defaultBindings(), 'xfCentre', 'KeyW')
    expect(r.stolenFrom).toBe('play:0')
    expect(actionFor(r.bindings, 'KeyW')!.id).toBe('xfCentre')
    expect(r.bindings['play:0']).toEqual([])
    expect(actionFor(rebind(r.bindings, 'xfCentre', null).bindings, 'KeyW')).toBeUndefined()
  })
  it('knows when the user is typing', () => {
    const el = (tagName: string, more = {}) => ({ tagName, ...more }) as unknown as EventTarget
    expect(isTyping(el('INPUT', { type: 'search' }))).toBe(true)
    expect(isTyping(el('TEXTAREA'))).toBe(true)
    expect(isTyping(el('DIV', { isContentEditable: true }))).toBe(true)
    expect(isTyping(el('INPUT', { type: 'checkbox' }))).toBe(false)
    expect(isTyping(el('BUTTON'))).toBe(false)
    expect(isTyping(null)).toBe(false)
  })
  it('labels keys the way they are printed', () => expect(keyLabel('Shift+BracketLeft')).toBe('Shift + ['))
})
