import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MightySession, MightyRunSource } from '../../../../shared/types'
import { NOTE_CHAT_REQUEST, sourceGroupOf } from '../mighty-shared'

let stops: Array<() => void> = []
beforeEach(() => {
  vi.stubGlobal('window', new EventTarget())
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  vi.unstubAllGlobals()
})
const listen = (apply: (text: string) => void): void => {
  stops.push(NOTE_CHAT_REQUEST.listen(apply))
}

describe('a request to open a voice note chat before the chat view is ready', () => {
  it('lands once the view starts listening', () => {
    NOTE_CHAT_REQUEST.request('call the dentist')
    const got: string[] = []
    listen((t) => got.push(t))
    expect(got).toEqual(['call the dentist'])
  })

  it('lands right away when the view is already listening', () => {
    const got: string[] = []
    listen((t) => got.push(t))
    NOTE_CHAT_REQUEST.request('buy milk')
    expect(got).toEqual(['buy milk'])
  })

  it('is used once: a view that re-mounts later does not open it again', () => {
    const first: string[] = []
    const second: string[] = []
    listen((t) => first.push(t))
    NOTE_CHAT_REQUEST.request('once')
    listen((t) => second.push(t))
    expect(first).toEqual(['once'])
    expect(second).toEqual([])
  })

  it('a view that stopped listening hears nothing, and the request waits for the next one', () => {
    const gone: string[] = []
    NOTE_CHAT_REQUEST.listen((t) => gone.push(t))()
    NOTE_CHAT_REQUEST.request('later')
    const next: string[] = []
    listen((t) => next.push(t))
    expect(gone).toEqual([])
    expect(next).toEqual(['later'])
  })

  it('the newest request wins when two arrive before anyone listens', () => {
    NOTE_CHAT_REQUEST.request('old')
    NOTE_CHAT_REQUEST.request('new')
    const got: string[] = []
    listen((t) => got.push(t))
    expect(got).toEqual(['new'])
  })
})

describe('sourceGroupOf', () => {
  const started = (source: MightyRunSource): MightySession =>
    ({ id: 's', turns: [{ source, q: 'q', a: '', ts: '2026-11-20T00:00:00Z', ok: true }] }) as unknown as MightySession

  it('a voice note gets its own group, apart from dictation and captures', () => {
    expect(sourceGroupOf(started('note'))).toBe('note')
    expect(sourceGroupOf(started('listen'))).toBe('capture')
    expect(sourceGroupOf(started('capture'))).toBe('capture')
  })
})
