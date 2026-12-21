import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  forgetLaunchedPane,
  liveAgentSessions,
  registerLaunchedSession,
  renameAgentSession,
  setAgentSessionsListener
} from '../http-listener'

const A = 'aaaa1111-2222-3333-4444-555555555555'
const B = 'aaaa1111-9999-3333-4444-555555555555'

const seed = (sessionId: string, pane: string): void =>
  registerLaunchedSession({ sessionId, pane, cwd: '/Users/dev/app', project: 'app', agent: 'claude' })
const nameOf = (sessionId: string): string | undefined =>
  liveAgentSessions().find((s) => s.sessionId === sessionId)?.stated

afterEach(() => {
  setAgentSessionsListener(null)
  forgetLaunchedPane('%1')
  forgetLaunchedPane('%2')
})

describe('renaming a session from Refresh', () => {
  it('overwrites a name the row already had', () => {
    seed(A, '%1')
    expect(renameAgentSession(A, 'Old name')).toBe(true)
    expect(renameAgentSession(A, '  Fix the login bug  ')).toBe(true)
    expect(nameOf(A)).toBe('Fix the login bug')
  })

  it('finds the row from the head of its id when only one row starts that way', () => {
    seed(A, '%1')
    expect(renameAgentSession(A.slice(0, 13), 'Ship it')).toBe(true)
    expect(nameOf(A)).toBe('Ship it')
  })

  it('renames nobody when the head of the id fits two rows', () => {
    seed(A, '%1')
    seed(B, '%2')
    expect(renameAgentSession('aaaa1111', 'Ship it')).toBe(false)
    expect([nameOf(A), nameOf(B)]).toEqual([undefined, undefined])
  })

  it.each([
    ['no id', undefined, 'Ship it'],
    ['a blank id', '   ', 'Ship it'],
    ['a blank name', A, '   ']
  ])('does nothing with %s', (_what, id, name) => {
    seed(A, '%1')
    expect(renameAgentSession(id, name)).toBe(false)
    expect(nameOf(A)).toBeUndefined()
  })

  it('tells the sidebar only when the name really changed', () => {
    seed(A, '%1')
    const changed = vi.fn()
    setAgentSessionsListener(changed)
    renameAgentSession(A, 'Ship it')
    renameAgentSession(A, 'Ship it')
    expect(changed).toHaveBeenCalledTimes(1)
  })
})
