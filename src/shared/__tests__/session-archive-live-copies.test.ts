import { describe, expect, it } from 'vitest'
import type { AgentRelaySessionInfo } from '../types'
import { mergeSessionArchive } from '../session-archive'

const s = (label: string, extra: Partial<AgentRelaySessionInfo>): AgentRelaySessionInfo =>
  ({ label, agent: 'claude', sessionId: 'same', ...extra }) as AgentRelaySessionInfo
const labels = (live: AgentRelaySessionInfo[]): string[] => mergeSessionArchive(live, {}).map((row) => row.label)

describe('two live rows for one session', () => {
  it('only the one that started first is listed, in either order', () => {
    const original = s('original', { since: 100 })
    const copy = s('copy', { agent: 'codex', since: 200 })
    expect(labels([original, copy])).toEqual(['original'])
    expect(labels([copy, original])).toEqual(['original'])
  })

  it('a running session is not hidden by an older row that has stopped', () => {
    const running = s('running', { agent: 'codex', since: 200 })
    expect(labels([s('stopped', { since: 100, stale: true }), running])).toContain('running')
  })

  it('rows that started together never hide each other', () => {
    expect(labels([s('a', { since: 100 }), s('b', { agent: 'codex', since: 100 })])).toHaveLength(2)
  })

  it('sessions with no id are never treated as copies', () => {
    expect(labels([s('a', { sessionId: undefined, since: 100 }), s('b', { sessionId: undefined, since: 200 })])).toHaveLength(2)
  })
})
