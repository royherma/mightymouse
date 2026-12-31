import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RelayResponseWire, RelaySnapshotWire } from '../../../shared/phone-remote-protocol'
import type { AgentRelayStatus, McpClientState } from '../../../shared/types'
import type { RelayRefusal } from '../../../shared/relay-cards'

// Snapshot at mount, then live off main's change feed — the same data the
// phone's Code sheet gets, never polled. `enabled` is the Settings toggle: the
// relay is opt-in, so an untoggled surface can never produce a card.

export interface AgentRelayFeed {
  enabled: boolean
  /** False until the first status reply lands. Callers that ACT on `enabled`
   *  being false -- bouncing off the Code tab, say -- must wait for this, or
   *  they fire on the startup gap where "off" and "not asked yet" look alike. */
  known: boolean
  status: AgentRelayStatus
  /** `configured: false` means installed but not connected yet. */
  clients: McpClientState[]
  pending: RelaySnapshotWire['pending']
  resolved: RelaySnapshotWire['resolved']
  /** Cleared without answering. Separate from `resolved` because only these
   *  can carry `undoable`. */
  dismissed: RelaySnapshotWire['dismissed']
  respond: (requestId: string, response: RelayResponseWire) => void
  /** Take a clear back. Only meaningful while the card says `undoable` -- past
   *  that the agent has already been told and there is nothing to call back. */
  undismiss: (requestId: string) => void
  /** Set when the store refused the last answer -- answered elsewhere, or the
   *  agent already gave up. Null the rest of the time. */
  refusal: RelayRefusal | null
  clearRefusal: () => void
}

const OFF: AgentRelayStatus = { enabled: false, running: false }

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  let countA = 0
  for (const k in ao) {
    if (ao[k] === undefined) continue
    countA++
    if (!deepEqual(ao[k], bo[k])) return false
  }
  let countB = 0
  for (const k in bo) {
    if (bo[k] !== undefined) countB++
  }
  return countA === countB
}

function sameStatusMeta(prev: AgentRelayStatus, next: AgentRelayStatus): boolean {
  const po = prev as unknown as Record<string, unknown>
  const no = next as unknown as Record<string, unknown>
  let countA = 0
  for (const k in po) {
    if (k === 'agentSessions' || po[k] === undefined) continue
    countA++
    if (!deepEqual(po[k], no[k])) return false
  }
  let countB = 0
  for (const k in no) {
    if (k !== 'agentSessions' && no[k] !== undefined) countB++
  }
  return countA === countB
}

function keepUnchanged(prev: AgentRelayStatus, next: AgentRelayStatus): AgentRelayStatus {
  if (prev === next) return prev
  const prevList = prev.agentSessions
  const nextList = next.agentSessions
  let agentSessions = nextList
  let kept = prevList === nextList
  if (!kept && prevList && nextList) {
    let byKey: Map<string, typeof prevList> | null = null
    let allKept = prevList.length === nextList.length
    const reused = new Array(nextList.length)
    for (let i = 0; i < nextList.length; i++) {
      const s = nextList[i]
      const atSame = prevList[i]
      if (atSame && deepEqual(atSame, s)) {
        reused[i] = atSame
        continue
      }
      if (!byKey) {
        byKey = new Map()
        for (const p of prevList) {
          const k = p.sessionId ?? p.origin?.ptyId ?? p.origin?.tmuxPane ?? p.label
          const bucket = byKey.get(k)
          if (bucket) bucket.push(p)
          else byKey.set(k, [p])
        }
      }
      const k = s.sessionId ?? s.origin?.ptyId ?? s.origin?.tmuxPane ?? s.label
      const match = byKey.get(k)?.find((p) => deepEqual(p, s))
      reused[i] = match ?? s
      allKept = false
    }
    kept = allKept
    agentSessions = kept ? prevList : reused
  }
  if (kept && sameStatusMeta(prev, next)) return prev
  return { ...next, agentSessions }
}

export function useAgentRelay(): AgentRelayFeed {
  const [status, setStatus] = useState<AgentRelayStatus>(OFF)
  const [clients, setClients] = useState<McpClientState[]>([])
  const [known, setKnown] = useState(false)
  const [snapshot, setSnapshot] = useState<RelaySnapshotWire>({ pending: [], resolved: [], dismissed: [] })
  const enabled = status.enabled

  useEffect(() => {
    let cancelled = false

    const refreshStatus = (): void => {
      window.api.agentRelayGetStatus().then((s) => {
        if (cancelled) return
        setStatus((prev) => keepUnchanged(prev, s))
        setKnown(true)
      })
    }
    const refreshClients = (): void => {
      window.api.agentRelayListClients().then((c) => {
        if (!cancelled) setClients((prev) => (deepEqual(prev, c) ? prev : c))
      })
    }
    const refreshEnabled = (): void => {
      refreshStatus()
      refreshClients()
    }
    refreshEnabled()
    window.api.agentRelayGetRequests().then((s) => {
      if (!cancelled) setSnapshot((prev) => (deepEqual(prev, s) ? prev : s))
    })

    const off = window.api.onAgentRelayRequestsChanged((next) => {
      setSnapshot((prev) => (deepEqual(prev, next) ? prev : next))
      setKnown(true)
      // A card can only exist because the relay is running, so its arrival is
      // also the answer to "is it on" — this is what picks up a toggle flipped
      // in Settings while the panel was already open.
      setStatus((prev) => (prev.enabled && prev.running ? prev : { ...prev, enabled: true, running: true }))
    })

    // Sessions push their own status, so the count moves the moment a terminal
    // opens or shuts rather than on the next poll.
    const offStatus = window.api.onAgentRelayStatusChanged((next) => {
      setStatus((prev) => keepUnchanged(prev, next))
      setKnown(true)
    })

    // Settings lives in another window, so a toggle there reaches us only when
    // the panel is next shown. Cheap: one IPC per focus.
    window.addEventListener('focus', refreshEnabled)
    const onVisible = (): void => {
      if (!document.hidden) refreshEnabled()
    }
    document.addEventListener('visibilitychange', onVisible)
    const poll = setInterval(() => {
      if (!document.hidden) refreshStatus()
    }, 5000)
    return () => {
      cancelled = true
      off()
      offStatus()
      clearInterval(poll)
      window.removeEventListener('focus', refreshEnabled)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // Set when the store refused an answer. The card vanishing and reappearing
  // with no explanation is the whole reason this exists: the protection has
  // always worked server-side, it was just invisible.
  const [refusal, setRefusal] = useState<RelayRefusal | null>(null)

  const respond = useCallback((requestId: string, response: RelayResponseWire): void => {
    // Drop it locally rather than waiting for the store's echo. The push that
    // follows is authoritative and restores the card if the store refused it
    // (already answered on the phone, or timed out).
    // A multi-question answer (questionIndex set) leaves the request PENDING at
    // the next question, so dropping it here would blank the card until the
    // store's echo put it back -- a flicker on every step of an interview.
    if (response.questionIndex === undefined) {
      setSnapshot((prev) => ({
        ...prev,
        pending: prev.pending.filter((r) => r.id !== requestId)
      }))
    }
    void window.api.agentRelayRespond(requestId, response).then((result) => {
      if (result === 'already-resolved') setRefusal({ requestId, kind: 'already-resolved' })
      else if (result === 'unknown') setRefusal({ requestId, kind: 'unknown' })
    })
  }, [])

  const undismiss = useCallback((requestId: string): void => {
    // No optimistic move here, unlike `respond`: undo puts a card BACK, and
    // showing it in the inbox before the store agreed would let a card the
    // window had already closed on flash into view and vanish again.
    void window.api.agentRelayUndismiss(requestId).then((ok) => {
      if (!ok) setRefusal({ requestId, kind: 'already-resolved' })
    })
  }, [])

  const clearRefusal = useCallback(() => setRefusal(null), [])

  return useMemo(
    () => ({
      enabled,
      known,
      status,
      clients,
      pending: snapshot.pending,
      resolved: snapshot.resolved,
      dismissed: snapshot.dismissed,
      respond,
      undismiss,
      refusal,
      clearRefusal
    }),
    [enabled, known, status, clients, snapshot, respond, undismiss, refusal, clearRefusal]
  )
}
