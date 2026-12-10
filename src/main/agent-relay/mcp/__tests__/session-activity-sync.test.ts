import { afterEach, describe, expect, it } from 'vitest'
import { connect, type Socket } from 'net'
import { CONFIG } from '../../../../shared/config'
import {
  addSessionTurnEndedListener,
  liveAgentSessions,
  sessionCompactingSince,
  setSessionTurnStartedListener,
  startAgentRelayMcp,
  stopAgentRelayMcp,
  syncAgentSessionActivity
} from '../http-listener'

const open: Socket[] = []
const started: string[] = []
const ended: string[] = []
addSessionTurnEndedListener((id) => ended.push(id))

function openSession(port: number, sessionId?: string, facts?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      const lines = [
        `GET ${CONFIG.AGENT_RELAY.PRESENCE_ROUTE} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Connection: keep-alive',
        `${CONFIG.AGENT_RELAY.IDENTITY_HEADER}: ShowAndTell/dev`
      ]
      if (sessionId) lines.push(`${CONFIG.AGENT_RELAY.SESSION_HEADER}: ${sessionId}`)
      if (facts) lines.push(`${CONFIG.AGENT_RELAY.FACTS_HEADER}: ${facts}`)
      socket.write(lines.join('\r\n') + '\r\n\r\n')
    })
    open.push(socket)
    socket.once('data', () => resolve(socket))
    socket.once('error', reject)
  })
}

afterEach(() => {
  for (const socket of open.splice(0)) socket.destroy()
  setSessionTurnStartedListener(null)
  started.length = 0
  ended.length = 0
  stopAgentRelayMcp()
})

async function withSession(sessionId?: string, facts?: object): Promise<void> {
  const port = ((await startAgentRelayMcp(0)) as { port: number }).port
  setSessionTurnStartedListener((id) => started.push(id))
  await openSession(port, sessionId, facts ? JSON.stringify(facts) : undefined)
}
const row = () => liveAgentSessions()[0]

describe('syncAgentSessionActivity (provider files drive the working dot)', () => {
  it('a busy fact starts the turn once; repeating it changes nothing', async () => {
    await withSession('cursor-1')
    expect(syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 1_000, lastActivityAt: 1_500 })).toBe(true)
    expect(row()).toMatchObject({ busySince: 1_000, lastActivityAt: 1_500 })
    expect(syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 1_000, lastActivityAt: 1_500 })).toBe(false)
    expect(started).toEqual(['cursor-1'])
  })

  it('later activity in the same turn keeps the turn start and moves the activity stamp', async () => {
    await withSession('cursor-1')
    syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 1_000, lastActivityAt: 1_500 })
    expect(syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 2_000, lastActivityAt: 2_500 })).toBe(true)
    expect(row()).toMatchObject({ busySince: 1_000, lastActivityAt: 2_500 })
    expect(started).toEqual(['cursor-1'])
  })

  it('activity defaults to the busy stamp when the provider gives none', async () => {
    await withSession('cursor-1')
    syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 1_000 })
    expect(row()).toMatchObject({ busySince: 1_000, lastActivityAt: 1_000 })
  })

  it('an ended fact clears busy, stamps the end and fires turn-ended once', async () => {
    await withSession('cursor-1')
    syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 1_000, lastActivityAt: 1_500 })
    expect(syncAgentSessionActivity({ sessionId: 'cursor-1' }, { lastTurnEndedAt: 3_000 })).toBe(true)
    expect(row().busySince).toBeUndefined()
    expect(row().lastActivityAt).toBeUndefined()
    expect(row().lastTurnEndedAt).toBe(3_000)
    expect(syncAgentSessionActivity({ sessionId: 'cursor-1' }, { lastTurnEndedAt: 3_000 })).toBe(false)
    expect(ended).toEqual(['cursor-1'])
  })

  it('a busy turn that just stops reporting ends at its last activity', async () => {
    await withSession('cursor-1')
    syncAgentSessionActivity({ sessionId: 'cursor-1' }, { busySince: 1_000, lastActivityAt: 1_500 })
    syncAgentSessionActivity({ sessionId: 'cursor-1' }, {})
    expect(row().lastTurnEndedAt).toBe(1_500)
    expect(ended).toEqual(['cursor-1'])
  })

  it('an idle session learning its end time is not a turn ending', async () => {
    await withSession('cursor-1')
    expect(syncAgentSessionActivity({ sessionId: 'cursor-1' }, { lastTurnEndedAt: 3_000 })).toBe(true)
    expect(row().lastTurnEndedAt).toBe(3_000)
    expect(ended).toEqual([])
  })

  it('compacting comes and goes with the fact', async () => {
    await withSession('oc-1')
    expect(syncAgentSessionActivity({ sessionId: 'oc-1' }, { compactingSince: 5_000 })).toBe(true)
    expect(sessionCompactingSince('oc-1')).toBe(5_000)
    expect(syncAgentSessionActivity({ sessionId: 'oc-1' }, { compactingSince: 5_000 })).toBe(false)
    expect(syncAgentSessionActivity({ sessionId: 'oc-1' }, {})).toBe(true)
    expect(sessionCompactingSince('oc-1')).toBeUndefined()
  })

  it('with no session id it matches the row by pid', async () => {
    await withSession(undefined, { repo: 'shop', pid: 4242 })
    expect(syncAgentSessionActivity({ pid: 9999 }, { busySince: 1_000 })).toBe(false)
    expect(row().busySince).toBeUndefined()
    expect(syncAgentSessionActivity({ pid: 4242 }, { busySince: 1_000 })).toBe(true)
    expect(row().busySince).toBe(1_000)
  })

  it('an unknown id with no pid touches nothing', async () => {
    await withSession('cursor-1')
    expect(syncAgentSessionActivity({ sessionId: 'nobody' }, { busySince: 1_000 })).toBe(false)
    expect(syncAgentSessionActivity({}, { busySince: 1_000 })).toBe(false)
    expect(row().busySince).toBeUndefined()
  })
})
