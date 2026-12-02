import { describe, it, expect } from 'vitest'
import type { AgentRelaySessionInfo } from '../types'
import { rememberSessions, sessionArchiveKey, type ArchiveEntries } from '../session-archive'

const NOW = 1_800_000_000_000

const s = (id: string, extra: Partial<AgentRelaySessionInfo> = {}): AgentRelaySessionInfo =>
  ({ label: `task ${id}`, agent: 'antigravity', sessionId: id, ...extra }) as AgentRelaySessionInfo

const entry = (session: AgentRelaySessionInfo, extra: Partial<ArchiveEntries[string]> = {}): ArchiveEntries => ({
  [sessionArchiveKey(session)]: { archived: false, session, seenAt: NOW, ...extra }
})

const ids = (entries: ArchiveEntries | null): string[] =>
  Object.values(entries ?? {}).map((e) => e.session.sessionId ?? '').sort()

describe("rememberSessions: Antigravity's placeholder agy-<pid> id", () => {
  it('never saves a live session still on its placeholder id', () => {
    expect(rememberSessions([s('agy-4242')], {}, NOW)).toBeNull()
  })

  it('saves the real conversation id that replaces the placeholder', () => {
    const real = '0b1c2d3e-0000-4000-8000-000000000001'
    expect(ids(rememberSessions([s('agy-4242'), s(real)], {}, NOW))).toEqual([real])
  })

  it('drops a placeholder an older build already saved', () => {
    const kept = s('0b1c2d3e-0000-4000-8000-000000000002')
    const next = rememberSessions([], { ...entry(s('agy-77')), ...entry(kept) }, NOW)
    expect(ids(next)).toEqual([kept.sessionId])
  })

  it('keeps a placeholder the user archived or pinned', () => {
    const archived = s('agy-1')
    const pinned = s('agy-2')
    const start = { ...entry(archived, { archived: true }), ...entry(pinned, { pinned: true }) }
    expect(rememberSessions([], start, NOW)).toBeNull()
  })

  it('only an exact agy-<digits> id is a placeholder', () => {
    const lookalikes = [s('agy-12x'), s('xagy-12'), s('agy-')]
    expect(ids(rememberSessions(lookalikes, {}, NOW))).toEqual(['agy-', 'agy-12x', 'xagy-12'])
  })
})
