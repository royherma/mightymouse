import { useCallback, useEffect, useRef, useState } from 'react'
import { CONFIG } from '../../../shared/config'

const DWELL_MS = 500
const GO_LIVE_MS = 8000

export type WakeState = { phase: 'idle' | 'waking' } | { phase: 'failed'; reason: string }

/** Terminal view needs a running agent: opening an ended chat there starts it again, once per visit. */
export function useWakeSession(input: {
  sessionId: string | undefined
  wanted: boolean
  canWake: boolean
  auto: boolean
  start: () => Promise<{ ok: boolean; reason?: string }>
}): { wake: WakeState; wakeNow: () => void; skipWake: () => void } {
  const { sessionId, wanted, canWake, auto, start } = input
  const [state, setState] = useState<{ id?: string; wake: WakeState }>({ wake: { phase: 'idle' } })
  const wake: WakeState = state.id === sessionId && canWake && wanted ? state.wake : { phase: 'idle' }
  const settled = useRef<string | undefined>(undefined)
  const latest = useRef({ start, canWake })
  useEffect(() => {
    latest.current = { start, canWake }
  })

  const wakeNow = useCallback((): void => {
    settled.current = sessionId
    const settle = (next: WakeState): void =>
      setState((prev) => (prev.id === sessionId ? { id: sessionId, wake: next } : prev))
    setState({ id: sessionId, wake: { phase: 'waking' } })
    void latest.current.start().then(
      (result) => {
        if (!result.ok) return settle({ phase: 'failed', reason: result.reason ?? '' })
        setTimeout(
          () =>
            settle(
              latest.current.canWake
                ? { phase: 'failed', reason: CONFIG.UI_LABELS.CODE_SESSION_WAKE_FAILED }
                : { phase: 'idle' }
            ),
          GO_LIVE_MS
        )
      },
      () => settle({ phase: 'failed', reason: CONFIG.UI_LABELS.CODE_SESSION_WAKE_FAILED })
    )
  }, [sessionId])

  const skipWake = useCallback((): void => {
    settled.current = sessionId
    setState({ wake: { phase: 'idle' } })
  }, [sessionId])

  useEffect(() => {
    if (!wanted) {
      settled.current = undefined
      return
    }
    // Seen running on this visit: an agent the user just closed must stay closed.
    if (!canWake) {
      settled.current = sessionId
      return
    }
    if (!auto || settled.current === sessionId) return
    const timer = setTimeout(() => {
      if (settled.current !== sessionId) wakeNow()
    }, DWELL_MS)
    return () => clearTimeout(timer)
  }, [sessionId, wanted, canWake, auto, wakeNow])

  return { wake, wakeNow, skipWake }
}
