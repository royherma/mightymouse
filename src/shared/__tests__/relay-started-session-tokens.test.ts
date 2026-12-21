import { describe, expect, it } from 'vitest'
import { matchStartedSession, startedSessionTokens } from '../relay-sessions'
import type { AgentRelaySessionInfo } from '../types'

const STARTED = 1_786_600_000_000
const start = { projectId: 'p1', projectName: 'Shop', startedAt: STARTED }

function session(id: string, over: Partial<AgentRelaySessionInfo> = {}): AgentRelaySessionInfo {
  return { label: `Shop - ${id}`, sessionId: id, project: { name: 'Shop' }, since: STARTED + 100, ...over }
}

describe('matchStartedSession with a known pane', () => {
  const mine = session('mine', { origin: { tmuxPane: '%7' } })

  it('opens the agent in that pane, not an earlier one in the same project', () => {
    const other = session('other', { since: STARTED + 1, origin: { tmuxPane: '%6' } })
    expect(matchStartedSession({ ...start, pane: '%7' }, [other, mine])).toBe(mine)
  })

  it('works before the start time is known', () => {
    expect(matchStartedSession({ projectId: 'p1', projectName: 'Shop', pane: '%7' }, [mine])).toBe(mine)
  })

  it('keeps waiting rather than falling back to another agent or an ended one', () => {
    const ended = session('ended', { stale: true, origin: { tmuxPane: '%7' } })
    const other = session('other', { origin: { tmuxPane: '%6' } })
    expect(matchStartedSession({ ...start, pane: '%7' }, [ended, other])).toBeUndefined()
  })
})

describe('an agent that was already there is never mistaken for the new one', () => {
  const old = session('agy-555', { pid: 555, origin: { tmuxPane: '%3' } })
  const before = startedSessionTokens(old)
  const fresh = session('fresh', { pid: 900, since: STARTED + 900, origin: { tmuxPane: '%9' } })

  it.each([
    ['its id changed but the pane is the same', { pid: 556, origin: { tmuxPane: '%3' } }],
    ['its id and pane changed but the process is the same', { pid: 555, origin: undefined }],
    ['only its name is the same', { pid: undefined, origin: undefined, label: 'Shop - agy-555' }]
  ])('%s', (_, over) => {
    const reborn = session('488ba23e', over)
    expect(matchStartedSession({ ...start, before }, [reborn])).toBeUndefined()
    expect(matchStartedSession({ ...start, before }, [reborn, fresh])).toBe(fresh)
  })

  it('a process number never counts as a pane or a name', () => {
    const numeric = session('555', { label: '555', pid: 1, origin: { tmuxPane: '%1' } })
    expect(matchStartedSession({ ...start, before }, [numeric])).toBe(numeric)
  })
})
