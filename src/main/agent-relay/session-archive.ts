import { readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { CONFIG } from '../../shared/config'
import type { AgentRelaySessionInfo, SessionMark, SessionMarks } from '../../shared/types'
import type { AgentSession } from './mcp/http-listener'
import {
  importEntries,
  markEntry,
  marksOf,
  mergeSessionArchive,
  parseArchiveEntries,
  rememberSessions,
  sessionArchiveKey,
  type ArchiveEntries,
  type ArchiveEntry
} from '../../shared/session-archive'
import { PATHS } from '../store/paths'
import { sessionsWorthListing } from '../../shared/relay-sessions'
import { agentVendor } from '../../shared/relay-status'

// Every status broadcast carries these rows to each surface, the phone included.
const ENDED_SHOWN = 80
const ENDED_KEPT = 500

let cache: ArchiveEntries | null = null

function entries(): ArchiveEntries {
  if (cache) return cache
  try {
    cache = parseArchiveEntries(JSON.parse(readFileSync(PATHS.AGENT_RELAY_SESSION_ARCHIVE, 'utf8')))
  } catch {
    cache = {}
  }
  return cache
}

function newestFirst(entries: ArchiveEntries): [string, ArchiveEntry][] {
  return Object.entries(entries).sort(([, a], [, b]) => (b.seenAt ?? 0) - (a.seenAt ?? 0))
}

function keepNewest(entries: ArchiveEntries, limit: number): ArchiveEntries {
  let unmarked = 0
  return Object.fromEntries(
    newestFirst(entries).filter(([, e]) => e.archived || e.pinned || unmarked++ < limit)
  )
}

const ENDED_PER_FOLDER_AGENT = 10

function shown(all: ArchiveEntries): ArchiveEntries {
  const newest = keepNewest(all, ENDED_SHOWN)
  const perShelf = new Map<string, number>()
  for (const [key, entry] of newestFirst(all)) {
    const shelf = `${entry.session.cwd ?? ''}\u001f${agentVendor(entry.session.agent) ?? entry.session.agent ?? ''}`
    const count = perShelf.get(shelf) ?? 0
    if (count >= ENDED_PER_FOLDER_AGENT) continue
    perShelf.set(shelf, count + 1)
    newest[key] = entry
  }
  return newest
}

function listable(all: ArchiveEntries): ArchiveEntries {
  const worth = new Set(sessionsWorthListing(Object.values(all).map((e) => e.session), marksOf(all), true))
  return Object.fromEntries(Object.entries(all).filter(([, e]) => worth.has(e.session)))
}

let pendingWrite: ArchiveEntries | null = null
let writeTimer: ReturnType<typeof setTimeout> | null = null
let writeInFlight: Promise<void> | null = null

function drainArchiveWrite(): Promise<void> {
  if (writeInFlight) return writeInFlight
  writeInFlight = (async () => {
    try {
      while (pendingWrite) {
        const snapshot = pendingWrite
        pendingWrite = null
        const tmp = `${PATHS.AGENT_RELAY_SESSION_ARCHIVE}.tmp`
        try {
          await writeFile(tmp, JSON.stringify(snapshot))
          await rename(tmp, PATHS.AGENT_RELAY_SESSION_ARCHIVE)
        } catch (err) {
          void err
        }
      }
    } finally {
      writeInFlight = null
    }
  })()
  return writeInFlight
}

function save(all: ArchiveEntries): void {
  const next = keepNewest(listable(all), ENDED_KEPT)
  cache = next
  pendingWrite = next
  if (writeTimer) clearTimeout(writeTimer)
  writeTimer = setTimeout(() => {
    writeTimer = null
    void drainArchiveWrite()
  }, CONFIG.AGENT_RELAY.SESSION_ARCHIVE_WRITE_DEBOUNCE_MS)
  writeTimer.unref?.()
}

export function flushSessionArchive(): Promise<void> {
  if (writeTimer) {
    clearTimeout(writeTimer)
    writeTimer = null
  }
  return drainArchiveWrite()
}

export function withRememberedSessions(listed: AgentRelaySessionInfo[]): {
  sessions: AgentRelaySessionInfo[]
  marks: SessionMarks
} {
  const worthKeeping = sessionsWorthListing(listed, marksOf(entries()), true)
  const next = rememberSessions(worthKeeping, entries(), Date.now())
  if (next) save(next)
  const all = entries()
  return { sessions: mergeSessionArchive(listed, shown(listable(all))), marks: marksOf(all) }
}

export function rememberedSession(ref: string): AgentSession | undefined {
  const all = Object.values(entries())
  const named = all.filter((e) => e.session.label === ref || e.session.stated === ref)
  const hit = all.find((e) => e.session.sessionId === ref) ?? (named.length === 1 ? named[0] : undefined)
  if (!hit) return undefined
  const { label, stated, tldr, cwd, sessionId, agent, since, staleSince } = hit.session
  const ended = staleSince ?? hit.seenAt ?? since ?? 0
  return { label, stated, tldr, cwd, sessionId, since: since ?? ended, staleSince: ended, facts: { agent } }
}

export function isSessionPinned(session: AgentRelaySessionInfo): boolean {
  return entries()[sessionArchiveKey(session)]?.pinned === true
}

export function markSession(session: AgentRelaySessionInfo, change: SessionMark): void {
  save(markEntry(entries(), session, change, Date.now()))
}

export function renameArchivedSession(ref: string, name: string): boolean {
  const clean = name.trim().slice(0, 120)
  if (!ref || !clean) return false
  const all = entries()
  const byId = Object.keys(all).filter((key) => all[key].session.sessionId === ref)
  const byRef = Object.keys(all).filter((key) => {
    const s = all[key].session
    return (
      !s.sessionId &&
      (s.stated === ref || s.origin?.ptyId === ref || s.origin?.tmuxPane === ref || s.label === ref)
    )
  })
  const hits = byId.length ? byId : byRef.length === 1 ? byRef : []
  if (!hits.length) return false
  const next: ArchiveEntries = {}
  for (const [key, entry] of Object.entries(all)) {
    if (!hits.includes(key)) {
      next[key] = entry
      continue
    }
    const updated: AgentRelaySessionInfo = { ...entry.session, stated: clean }
    const nextKey = sessionArchiveKey(updated)
    next[nextKey] = { ...entry, session: updated }
  }
  save(next)
  return true
}

export function importSessionArchive(incoming: unknown): void {
  save(importEntries(entries(), parseArchiveEntries(incoming)))
}
