import type { AgentRelaySessionInfo, SessionMark, SessionMarks } from './types'

export const LEGACY_ARCHIVE_STORAGE_KEY = 'mm.relay.sessions.archive.v1'
const REMEMBER_MS = 14 * 24 * 60 * 60 * 1000
const SEEN_REFRESH_MS = 60 * 60 * 1000
const ACTIVITY_REFRESH_MS = 60 * 1000
// Antigravity's placeholder id until its conversation exists; the real id re-registers seconds later.
const INTERIM_AGY_ID = /^agy-\d+$/

export type ArchiveEntry = {
  archived: boolean
  archivedAt?: number
  pinned?: boolean
  session: AgentRelaySessionInfo
  seenAt?: number
}
export type ArchiveEntries = Record<string, ArchiveEntry>

export function sessionArchiveKey(session: AgentRelaySessionInfo): string {
  return JSON.stringify(
    session.sessionId
      ? [session.agent, session.sessionId]
      : [session.agent, session.cwd, session.stated ?? session.label, session.since]
  )
}

export function parseArchiveEntries(value: unknown): ArchiveEntries {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid archive')
  for (const entry of Object.values(value)) {
    if (!entry || typeof entry.archived !== 'boolean' || typeof entry.session?.label !== 'string') {
      throw new Error('Invalid archive entry')
    }
  }
  return value as ArchiveEntries
}

function stored(session: AgentRelaySessionInfo): AgentRelaySessionInfo {
  const project = session.project && { name: session.project.name, icon: session.project.icon }
  return { ...session, project, hostAppIconPngBase64: undefined }
}

export function markEntry(
  entries: ArchiveEntries,
  session: AgentRelaySessionInfo,
  change: SessionMark,
  now: number
): ArchiveEntries {
  const key = sessionArchiveKey(session)
  const previous = entries[key]
  const archived = change.archived ?? previous?.archived ?? false
  const archivedAt =
    change.archived === true ? now : change.archived === false ? undefined : previous?.archivedAt
  return {
    ...entries,
    [key]: {
      archived,
      ...(archivedAt !== undefined ? { archivedAt } : {}),
      pinned: (change.pinned ?? previous?.pinned) || undefined,
      session: stored(session),
      seenAt: previous?.seenAt ?? now
    }
  }
}

export function importEntries(current: ArchiveEntries, incoming: ArchiveEntries): ArchiveEntries {
  const next = { ...current }
  for (const [key, entry] of Object.entries(incoming)) {
    const mine = next[key]
    next[key] = mine
      ? { ...mine, archived: mine.archived || entry.archived, pinned: mine.pinned || entry.pinned || undefined }
      : { ...entry, session: stored(entry.session) }
  }
  return next
}

function sameSnapshot(previous: AgentRelaySessionInfo, snapshot: AgentRelaySessionInfo): boolean {
  const activityDrift = (snapshot.lastActivityAt ?? 0) - (previous.lastActivityAt ?? 0)
  if (Math.abs(activityDrift) >= ACTIVITY_REFRESH_MS) return false
  return (
    JSON.stringify({ ...previous, lastActivityAt: undefined }) ===
    JSON.stringify({ ...snapshot, lastActivityAt: undefined })
  )
}

function resumedAfterArchive(previous: ArchiveEntry, snapshot: AgentRelaySessionInfo): boolean {
  if (!previous.archived) return false
  const cutoff = previous.archivedAt ?? previous.seenAt ?? 0
  if (
    snapshot.busySince !== undefined &&
    snapshot.busySince !== previous.session.busySince &&
    snapshot.busySince >= cutoff
  ) {
    return true
  }
  if (
    previous.session.busySince === undefined &&
    snapshot.lastTurnEndedAt !== undefined &&
    snapshot.lastTurnEndedAt !== previous.session.lastTurnEndedAt &&
    snapshot.lastTurnEndedAt >= cutoff
  ) {
    return true
  }
  return (snapshot.waiting ?? 0) > 0 && !(previous.session.waiting && previous.session.waiting > 0)
}

export function rememberSessions(
  live: AgentRelaySessionInfo[],
  entries: ArchiveEntries,
  now: number
): ArchiveEntries | null {
  let changed = false
  const next: ArchiveEntries = {}
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry.archived && !entry.pinned && INTERIM_AGY_ID.test(entry.session.sessionId ?? '')) changed = true
    else if (
      !entry.archived &&
      !entry.pinned &&
      entry.seenAt !== undefined &&
      now - entry.seenAt > REMEMBER_MS
    )
      changed = true
    else if (entry.session.project?.imageBase64) {
      next[key] = { ...entry, session: stored(entry.session) }
      changed = true
    } else next[key] = entry
  }
  for (const session of live) {
    if (!session.sessionId || session.stale || INTERIM_AGY_ID.test(session.sessionId)) continue
    const key = sessionArchiveKey(session)
    const previous = next[key]
    const rawSnapshot = stored(session)
    const snapshot =
      !rawSnapshot.parentSessionId && previous?.session.parentSessionId
        ? {
            ...rawSnapshot,
            parentSessionId: previous.session.parentSessionId,
            parentPane: rawSnapshot.parentPane ?? previous.session.parentPane,
            delegateTaskId: rawSnapshot.delegateTaskId ?? previous.session.delegateTaskId
          }
        : rawSnapshot
    const unarchived = previous ? resumedAfterArchive(previous, snapshot) : false
    const same = !unarchived && previous && sameSnapshot(previous.session, snapshot)
    if (same && previous.seenAt !== undefined && now - previous.seenAt < SEEN_REFRESH_MS) continue
    const archived = unarchived ? false : (previous?.archived ?? false)
    const archivedAt = unarchived ? undefined : previous?.archivedAt
    next[key] = {
      archived,
      ...(archivedAt !== undefined ? { archivedAt } : {}),
      pinned: previous?.pinned,
      session: snapshot,
      seenAt: now
    }
    changed = true
  }
  return changed ? next : null
}

export function mergeSessionArchive(
  live: AgentRelaySessionInfo[],
  entries: ArchiveEntries
): AgentRelaySessionInfo[] {
  const isCopy = (s: AgentRelaySessionInfo): boolean =>
    !!s.sessionId && live.some((o) => o.sessionId === s.sessionId && !o.stale && (o.since ?? 0) < (s.since ?? 0))
  const known = new Map(
    live
      .filter((s) => !isCopy(s))
      .map((session) => {
        const key = sessionArchiveKey(session)
        const prev = entries[key]?.session
        const hydrated =
          !session.parentSessionId && prev?.parentSessionId
            ? {
                ...session,
                parentSessionId: prev.parentSessionId,
                parentPane: session.parentPane ?? prev.parentPane,
                delegateTaskId: session.delegateTaskId ?? prev.delegateTaskId
              }
            : session
        return [key, hydrated] as const
      })
  )
  const ids = new Set(live.flatMap((session) => (session.sessionId ? [session.sessionId] : [])))
  const newestFirst = Object.entries(entries).sort(([, a], [, b]) => (b.session.since ?? 0) - (a.session.since ?? 0))
  for (const [key, entry] of newestFirst) {
    const id = entry.session.sessionId
    if (known.has(key) || (id && ids.has(id))) continue
    if (id) ids.add(id)
    known.set(key, { ...entry.session, stale: true, canWrapUp: false })
  }
  return [...known.values()]
}

export function marksOf(entries: ArchiveEntries): SessionMarks {
  const marks: SessionMarks = {}
  for (const [key, entry] of Object.entries(entries)) {
    if (entry.archived || entry.pinned) marks[key] = { archived: entry.archived || undefined, pinned: entry.pinned }
  }
  return marks
}
