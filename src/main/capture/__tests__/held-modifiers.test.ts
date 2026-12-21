import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VC } from '../../../shared/shortcuts'

type Key = { keycode: number; altKey: boolean; ctrlKey: boolean; shiftKey: boolean; metaKey: boolean }
const h = vi.hoisted(() => ({
  hook: new Map<string, (e: unknown) => void>(),
  fn: null as ((down: boolean) => void) | null
}))

vi.mock('../uiohook-manager', () => ({
  acquire: () => () => {},
  isAvailable: () => true,
  on: (type: string, cb: (e: unknown) => void) => {
    h.hook.set(type, cb)
    return () => h.hook.delete(type)
  }
}))
vi.mock('../../platform', () => ({
  capabilities: { fnKey: true },
  input: {
    onFnEdge: (cb: (down: boolean) => void) => {
      h.fn = cb
      return () => undefined
    },
    stopFnWatch: () => {}
  }
}))
vi.mock('../../store/prefs', () => ({ PREFS: { getFnListenEnabled: () => true, getShiftListenEnabled: () => false } }))
vi.mock('../../active-copy', () => ({ isActiveCopy: () => true }))
vi.mock('../../voice-route-window', () => ({ sendActionChordMods: () => {} }))
vi.mock('../../tour-hotkey-probe', () => ({
  isProbeArmed: () => false,
  probeIntercept: () => false,
  probeObserveKey: () => {},
  probeWrongKey: () => {}
}))

import { __resetListenStateForTests, startCaptureHotkey, stopCaptureHotkey, type Handlers } from '../capture-hotkey'

const key = (keycode: number, mods: Partial<Key> = {}): Key => ({ keycode, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, ...mods })
const down = (k: Key): void => h.hook.get('keydown')!(k)
const up = (k: Key): void => h.hook.get('keyup')!(k)
const LETTER_A = 30

const routeNow = vi.fn()
const listen = vi.fn()
const handlers = new Proxy({} as Handlers, {
  get: (_t, name) => (name === 'onListenRouteNow' ? routeNow : name === 'onListen' ? listen : () => false)
})

beforeEach(() => {
  vi.useFakeTimers()
  routeNow.mockReset()
  listen.mockReset()
  expect(startCaptureHotkey(handlers)).toBe(true)
  down(key(LETTER_A))
  up(key(LETTER_A))
  routeNow.mockReset()
})
afterEach(() => {
  stopCaptureHotkey()
  __resetListenStateForTests()
  vi.useRealTimers()
})

describe('the "Where should this go" card opens on a recording only while Option is really down', () => {
  it('Option held, then fn: the card opens', () => {
    down(key(VC.ALT_L))
    h.fn!(true)
    expect(listen).toHaveBeenCalledTimes(1)
    expect(routeNow).toHaveBeenCalledTimes(1)
  })

  it('a lost Option key-up is forgotten at the next key typed', () => {
    down(key(VC.ALT_L))
    down(key(LETTER_A))
    up(key(LETTER_A))
    h.fn!(true)
    expect(listen).toHaveBeenCalledTimes(1)
    expect(routeNow).not.toHaveBeenCalled()
  })

  it('a key typed while Option is still down does not drop it', () => {
    down(key(VC.ALT_L))
    down(key(LETTER_A, { altKey: true }))
    up(key(LETTER_A, { altKey: true }))
    h.fn!(true)
    expect(routeNow).toHaveBeenCalledTimes(1)
  })

  it('a lost Cmd key-up no longer blocks a bare Option tap from opening the card', () => {
    down(key(VC.META_L))
    down(key(LETTER_A))
    up(key(LETTER_A))
    down(key(VC.ALT_L))
    up(key(VC.ALT_L))
    expect(routeNow).toHaveBeenCalledTimes(1)
  })
})
