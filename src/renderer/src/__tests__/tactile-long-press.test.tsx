import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import {
  closeTactileDeck,
  getTactileRuntime,
  setTactileMode,
  useTactileCommand,
  type TactileCommandState
} from '../tactile-mode'

afterEach(() => {
  closeTactileDeck()
  setTactileMode(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('tactile long-press separation', () => {
  it('holding a bottom bar option past 280ms charges without opening deckOpen', () => {
    const reply = vi.fn(async () => ({ ok: true }))
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    let rafId = 0
    const rafQueue = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = ++rafId
      rafQueue.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue.delete(id)
    })
    vi.stubGlobal('window', {
      api: { agentRelaySessionReply: reply },
      setTimeout: () => 0,
      clearTimeout: () => {}
    })

    const flushFrame = (advanceMs: number): void => {
      now += advanceMs
      const pending = [...rafQueue.entries()]
      rafQueue.clear()
      for (const [, cb] of pending) cb(now)
    }

    let state: TactileCommandState | undefined
    const shown = [{ sessionId: 's1', label: 's1', since: 1 }] as AgentRelaySessionInfo[]
    const Probe = (): null => {
      state = useTactileCommand({
        enabled: true,
        setEnabled: () => {},
        shown,
        cols: 1,
        paneKey: (s) => s.sessionId!,
        needsYou: () => false,
        onZoom: () => {}
      })
      return null
    }

    setTactileMode(true)
    renderToStaticMarkup(<Probe />)

    state!.startCharge(0, { id: 'ai-0', label: 'Ship it', sendText: 'Ship it', chargeable: true })
    flushFrame(400)
    expect(getTactileRuntime().deckOpen).toBe(false)

    flushFrame(700)
    expect(getTactileRuntime().deckOpen).toBe(false)

    state!.releaseCharge()
    expect(reply).toHaveBeenCalledWith(
      's1',
      expect.stringContaining('Make it 100x better')
    )
    expect(getTactileRuntime().deckOpen).toBe(false)
  })
})
