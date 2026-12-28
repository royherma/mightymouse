import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeHelper extends EventEmitter {
  killed = false
  written: string[] = []
  stdin = { writable: true, write: (s: string) => void this.written.push(s) }
  stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
  stderr = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
  constructor(readonly speed: string) {
    super()
  }
  kill(): void {
    this.killed = true
  }
}

const h = vi.hoisted(() => ({ started: [] as unknown[] }))
const started = h.started as FakeHelper[]

vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  spawn: (_bin: string, args: string[]) => {
    const helper = new FakeHelper(args[0])
    started.push(helper)
    return helper
  }
}))
vi.mock('fs', async (orig) => ({ ...(await orig<typeof import('fs')>()), existsSync: () => true }))
vi.mock('../helpers', () => ({ resolveHelper: () => '/helpers/cursor-boost' }))

import { setCursorBoost, stopCursorBoost } from '../cursor-boost'

beforeEach(() => {
  vi.useFakeTimers()
  started.length = 0
})
afterEach(() => {
  stopCursorBoost()
  vi.useRealTimers()
})

describe('cursor boost helper', () => {
  it('changing the speed talks to the running helper instead of starting a second one', () => {
    setCursorBoost(true, 1.5)
    setCursorBoost(true, 2)
    expect(started.map((p) => p.speed)).toEqual(['1.5'])
    expect(started[0].written).toEqual(['2\n'])
  })

  it('comes back at the current speed after a crash', () => {
    setCursorBoost(true, 1.5)
    setCursorBoost(true, 2)
    started[0].emit('exit', 1)
    vi.advanceTimersByTime(60_000)
    expect(started.map((p) => p.speed)).toEqual(['1.5', '2'])
  })

  it('does not keep restarting when Accessibility is denied', () => {
    setCursorBoost(true, 1.5)
    started[0].emit('exit', 2)
    vi.advanceTimersByTime(60_000)
    expect(started).toHaveLength(1)
  })

  it('stays off when switched off, even with a restart already pending', () => {
    setCursorBoost(true, 1.5)
    started[0].emit('exit', 1)
    setCursorBoost(false, 1.5)
    vi.advanceTimersByTime(60_000)
    expect(started).toHaveLength(1)
  })

  it('off then on quickly leaves exactly one helper running', () => {
    setCursorBoost(true, 1.5)
    setCursorBoost(false, 1.5)
    setCursorBoost(true, 1.5)
    started[0].emit('exit', null)
    vi.advanceTimersByTime(60_000)
    expect(started.filter((p) => !p.killed)).toHaveLength(1)
    expect(started).toHaveLength(2)
  })
})
