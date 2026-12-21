import { describe, it, expect } from 'vitest'
import { startedSession } from '../starting-agent'
import { startedSessionTokens } from '../../../../shared/relay-sessions'
import type { AgentRelaySessionInfo } from '../../../../shared/types'

const ended: AgentRelaySessionInfo = {
  label: 'ShowAndTell/dev',
  sessionId: 'b84d1cce',
  cwd: '/work/ShowAndTell',
  since: 1_000,
  stale: true,
  origin: { tmuxPane: '%43' }
}
const live: AgentRelaySessionInfo = {
  label: 'jobboard/main',
  sessionId: 'new',
  cwd: '/work/jobboard',
  since: 9_000,
  origin: { tmuxPane: '%43' }
}
const started = { pane: '%43', cwd: '/work/jobboard', since: 9_000 }

describe('startedSession', () => {
  it('waits for the new session when only an ended one holds the same pane id', () => {
    expect(startedSession([ended], started)).toBeUndefined()
  })

  it('picks the live session over an ended one that held the pane id before', () => {
    expect(startedSession([ended, live], started)).toBe(live)
  })

  describe('opened in a terminal app, so there is no pane to match', () => {
    const opened = { pane: '', cwd: '/work/jobboard', since: 9_000 }
    const agent = (sessionId: string, over: Partial<AgentRelaySessionInfo> = {}): AgentRelaySessionInfo => ({
      label: `jobboard/main - ${sessionId}`,
      sessionId,
      cwd: '/work/jobboard',
      since: 9_500,
      ...over
    })

    it('skips the agent that was already working in that folder, even after it reconnects', () => {
      const old = agent('old', { pid: 41 })
      const before = startedSessionTokens(old)
      const reconnected = agent('old-new-id', { pid: 41, since: 9_900 })
      const mine = agent('mine', { pid: 77 })
      expect(startedSession([reconnected], { ...opened, before })).toBeUndefined()
      expect(startedSession([reconnected, mine], { ...opened, before })).toBe(mine)
    })

    it('skips an ended agent and one in a folder that only starts with the same name', () => {
      const endedHere = agent('ended', { stale: true })
      const neighbour = agent('neighbour', { cwd: '/work/jobboard-old' })
      expect(startedSession([endedHere, neighbour], opened)).toBeUndefined()
    })
  })
})
