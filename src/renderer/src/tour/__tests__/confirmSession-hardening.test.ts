import { describe, it, expect, vi } from 'vitest'
import { startSession, type SessionDeps } from '../confirmSession'
import { TIMING } from '../hotkeyConfirmMachine'
import { TOUR } from '../../../../shared/tour/constants'
import type { TourProbeEventPayload } from '../../../../shared/tour/types'

function harness(overrides: Partial<SessionDeps> = {}) {
  let probe: ((p: TourProbeEventPayload) => void) | null = null
  const pending = new Map<number, { fn: () => void; ms: number }>()
  const states: Parameters<SessionDeps['onStateChange']>[0][] = []
  let nextId = 1
  const deps: SessionDeps = {
    arm: () => {},
    disarm: () => {},
    unlockMs: TIMING.UNLOCK_MS,
    advanceMs: TIMING.ADVANCE_MS,
    subscribe: (cb) => {
      probe = cb
      return () => {
        probe = null
      }
    },
    hasFocus: () => true,
    now: () => 0,
    setTimeout: (fn, ms) => {
      const id = nextId++
      pending.set(id, { fn, ms })
      return id
    },
    clearTimeout: (id) => {
      pending.delete(id)
    },
    addFocusListener: () => () => {},
    onConfirmed: vi.fn(),
    onStateChange: (s) => states.push(s),
    analytics: { confirmed: vi.fn(), timedOut: vi.fn() },
    ...overrides
  }
  const timersWith = (ms: number): number[] => [...pending].filter(([, t]) => t.ms === ms).map(([id]) => id)
  const fire = (id: number): void => {
    const t = pending.get(id)
    pending.delete(id)
    t?.fn()
  }
  const fireAll = (): void => {
    for (const id of [...pending.keys()]) fire(id)
  }
  return { deps, emit: (p: TourProbeEventPayload) => probe?.(p), timersWith, fire, fireAll, states }
}

describe('tour confirm session after Wave 1 hardening', () => {
  it('a wrong key after a correct press keeps the step confirmed and still advances', () => {
    const h = harness()
    startSession('welcome-main', h.deps)
    h.emit({ kind: 'hit' })
    h.emit({ kind: 'wrong', expected: 'main' })
    expect(h.states.at(-1)?.state).toBe(TOUR.CONFIRM_STATE.confirmed)
    expect(h.timersWith(TIMING.WRONG_RESET_MS)).toHaveLength(0)
    h.fireAll()
    expect(h.deps.onConfirmed).toHaveBeenCalledTimes(1)
  })

  it('a correct press cancels the unlock timer, so timedOut never fires after a confirm', () => {
    const h = harness()
    startSession('capture', h.deps)
    h.emit({ kind: 'hit' })
    expect(h.timersWith(TIMING.UNLOCK_MS)).toHaveLength(0)
    h.fireAll()
    expect(h.deps.analytics.timedOut).not.toHaveBeenCalled()
  })

  it('a duplicate hit reports confirmed once and queues one advance timer', () => {
    const h = harness({ advanceMs: 2_600 })
    startSession('capture', h.deps)
    h.emit({ kind: 'hit' })
    h.emit({ kind: 'hit' })
    expect(h.deps.analytics.confirmed).toHaveBeenCalledTimes(1)
    expect(h.timersWith(2_600)).toHaveLength(1)
  })

  it('a hit while the wrong flash is showing cancels the reset, so it stays confirmed', () => {
    const h = harness()
    startSession('welcome-main', h.deps)
    h.emit({ kind: 'wrong', expected: 'main' })
    expect(h.timersWith(TIMING.WRONG_RESET_MS)).toHaveLength(1)
    h.emit({ kind: 'hit' })
    expect(h.timersWith(TIMING.WRONG_RESET_MS)).toHaveLength(0)
    expect(h.states.at(-1)?.state).toBe(TOUR.CONFIRM_STATE.confirmed)
  })

  it('two wrong keys in a row leave one reset timer, not two racing', () => {
    const h = harness()
    startSession('welcome-main', h.deps)
    h.emit({ kind: 'wrong', expected: 'main' })
    h.emit({ kind: 'wrong', expected: 'main' })
    const resets = h.timersWith(TIMING.WRONG_RESET_MS)
    expect(resets).toHaveLength(1)
    h.fire(resets[0])
    expect(h.states.at(-1)?.state).toBe(TOUR.CONFIRM_STATE.idle)
  })
})
