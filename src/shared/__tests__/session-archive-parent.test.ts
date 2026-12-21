import { describe, expect, it } from 'vitest'
import type { AgentRelaySessionInfo } from '../types'
import { mergeSessionArchive, rememberSessions, sessionArchiveKey, type ArchiveEntries } from '../session-archive'

const NOW = 1_800_000_000_000
const HOUR = 60 * 60 * 1000

const s = (id: string, extra: Partial<AgentRelaySessionInfo> = {}): AgentRelaySessionInfo =>
  ({ label: `task ${id}`, agent: 'claude', sessionId: id, ...extra }) as AgentRelaySessionInfo

const child = s('kid', { parentSessionId: 'boss', parentPane: 'pane-1', delegateTaskId: 'task-7' })
const remembered = (session: AgentRelaySessionInfo, seenAt = NOW - 2 * HOUR): ArchiveEntries => ({
  [sessionArchiveKey(session)]: { archived: false, session, seenAt }
})

describe('rememberSessions keeps a helper tied to the session that started it', () => {
  it('keeps the parent link when the live row comes back without one', () => {
    const next = rememberSessions([s('kid')], remembered(child), NOW)
    expect(next?.[sessionArchiveKey(child)].session).toMatchObject({
      parentSessionId: 'boss',
      parentPane: 'pane-1',
      delegateTaskId: 'task-7'
    })
  })

  it('lets a fresh parent link on the live row win over the remembered one', () => {
    const next = rememberSessions([s('kid', { parentSessionId: 'other' })], remembered(child), NOW)
    expect(next?.[sessionArchiveKey(child)].session.parentSessionId).toBe('other')
    expect(next?.[sessionArchiveKey(child)].session.parentPane).toBeUndefined()
  })

  it('keeps the live pane when only the parent id was lost', () => {
    const next = rememberSessions([s('kid', { parentPane: 'pane-2' })], remembered(child), NOW)
    expect(next?.[sessionArchiveKey(child)].session).toMatchObject({ parentSessionId: 'boss', parentPane: 'pane-2' })
  })

  it('does not count a lost-then-restored parent link as a change worth rewriting the file', () => {
    const fresh = remembered(child, NOW - 1000)
    expect(rememberSessions([s('kid')], fresh, NOW)).toBeNull()
  })
})

describe('mergeSessionArchive shows a live helper under its parent', () => {
  it('fills the parent link on a live row from the archive', () => {
    const [row] = mergeSessionArchive([s('kid')], remembered(child))
    expect(row).toMatchObject({ sessionId: 'kid', parentSessionId: 'boss', parentPane: 'pane-1', delegateTaskId: 'task-7' })
    expect(row.stale).toBeUndefined()
  })

  it('leaves a live row that already names its parent alone', () => {
    const [row] = mergeSessionArchive([s('kid', { parentSessionId: 'other' })], remembered(child))
    expect(row.parentSessionId).toBe('other')
  })

  it('leaves an unrelated live row without a parent', () => {
    const rows = mergeSessionArchive([s('solo')], remembered(child))
    expect(rows.find((r) => r.sessionId === 'solo')?.parentSessionId).toBeUndefined()
    expect(rows.find((r) => r.sessionId === 'kid')).toMatchObject({ stale: true, parentSessionId: 'boss' })
  })
})
