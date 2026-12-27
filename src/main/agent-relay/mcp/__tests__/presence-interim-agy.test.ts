import { describe, it, expect, afterEach, vi } from 'vitest'
import { connect, type Socket } from 'net'
import { CONFIG } from '../../../../shared/config'

vi.mock('../session-starts', () => ({ recallSessionStart: () => undefined, rememberSessionStart: () => {} }))

const {
  startAgentRelayMcp,
  stopAgentRelayMcp,
  liveAgentSessions,
  registerLaunchedSession
} = await import('../http-listener')

const open: Socket[] = []

function openSession(
  port: number,
  sessionId: string,
  agentPid: number,
  origin?: Record<string, string>
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      const lines = [
        `GET ${CONFIG.AGENT_RELAY.PRESENCE_ROUTE} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Connection: keep-alive',
        `${CONFIG.AGENT_RELAY.IDENTITY_HEADER}: app/main`,
        `${CONFIG.AGENT_RELAY.CWD_HEADER}: /Users/dev/app`,
        `${CONFIG.AGENT_RELAY.SESSION_HEADER}: ${sessionId}`,
        `${CONFIG.AGENT_RELAY.FACTS_HEADER}: ${JSON.stringify({ agent: 'antigravity', agentPid })}`,
        ...(origin ? [`${CONFIG.AGENT_RELAY.ORIGIN_HEADER}: ${JSON.stringify(origin)}`] : [])
      ]
      socket.write(lines.join('\r\n') + '\r\n\r\n')
    })
    open.push(socket)
    socket.once('data', () => resolve(socket))
    socket.once('error', reject)
  })
}

const waitMs = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

afterEach(() => {
  for (const socket of open.splice(0)) socket.destroy()
  stopAgentRelayMcp()
})

const REAL = '0b1c2d3e-0000-4000-8000-000000000001'

describe("Antigravity's placeholder row is replaced by its real conversation", () => {
  it('the real id takes the row over and keeps the placeholder start time', async () => {
    const port = ((await startAgentRelayMcp(0)) as { port: number }).port
    await openSession(port, 'agy-4321', 4321)
    const started = liveAgentSessions()[0].since
    await waitMs(20)
    await openSession(port, REAL, 4321)
    const live = liveAgentSessions()
    expect(live.map((s) => s.sessionId)).toEqual([REAL])
    expect(live[0].since).toBe(started)
  })

  it("another agent's placeholder stays", async () => {
    const port = ((await startAgentRelayMcp(0)) as { port: number }).port
    await openSession(port, 'agy-1111', 1111)
    await openSession(port, REAL, 2222)
    expect(liveAgentSessions().map((s) => s.sessionId).sort()).toEqual([REAL, 'agy-1111'].sort())
  })

  it('keeps the resumed conversation id and name when the shim connects with an interim agy-<pid> id', async () => {
    const port = ((await startAgentRelayMcp(0)) as { port: number }).port
    registerLaunchedSession({
      sessionId: REAL,
      pane: 'pty-resume-1',
      cwd: '/Users/dev/app',
      project: 'app',
      agent: 'antigravity',
      named: { label: 'app - 0b1c2d3e', stated: 'Analyze clipaste screenshot error' }
    })
    await openSession(port, 'agy-9876', 9876, { ptyId: 'pty-resume-1', termProgram: 'mightymouse' })
    const live = liveAgentSessions()
    expect(live).toHaveLength(1)
    expect(live[0].sessionId).toBe(REAL)
    expect(live[0].stated).toBe('Analyze clipaste screenshot error')
  })
})
