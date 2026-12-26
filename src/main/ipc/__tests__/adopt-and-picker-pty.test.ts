import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { connect, type Socket } from 'net'
import { CONFIG } from '../../../shared/config'
import type { RelayRequest } from '../../agent-relay/store'

const mockCapturePtyScreen = vi.fn()
const mockWritePtyKeys = vi.fn()
const mockWritePtyText = vi.fn()

vi.mock('../../pty/pty-manager', () => ({
  capturePtyScreen: (...args: unknown[]) => mockCapturePtyScreen(...args),
  capturePtyTail: vi.fn(() => null),
  findInPty: vi.fn(() => null),
  isPtyAlive: vi.fn(() => true),
  writePtyKeys: (...args: unknown[]) => mockWritePtyKeys(...args),
  writePtyText: (...args: unknown[]) => mockWritePtyText(...args)
}))

vi.mock('../../pty/pty-daemon-client', () => ({
  daemonCapturePtyScreen: vi.fn(async () => null),
  daemonCapturePtyTail: vi.fn(async () => null),
  daemonFindInPty: vi.fn(async () => null),
  daemonHasPtySync: vi.fn(() => false),
  daemonIsPtyAliveSync: vi.fn(() => false),
  daemonWritePtyKeys: vi.fn(async () => false),
  daemonWritePtyText: vi.fn(async () => false),
  isDaemonConnected: vi.fn(() => true)
}))

vi.mock('../../agent-relay/mcp/session-starts', () => ({
  recallSessionStart: () => undefined,
  rememberSessionStart: () => {}
}))

const { sendPickerAnswer } = await import('../../agent-relay/picker-keys')
const { startAgentRelayMcp, stopAgentRelayMcp, hasRegisteredShim } = await import(
  '../../agent-relay/mcp/http-listener'
)

function makeAskRequest(overrides: Partial<RelayRequest> & { params?: Partial<RelayRequest['params']> }): RelayRequest {
  return {
    id: 'req-1',
    verb: 'ask',
    status: 'resolved',
    createdAt: Date.now(),
    timeoutMs: 60_000,
    buffered: [],
    resolvedVia: 'chip',
    ...overrides,
    params: {
      question: 'Pick one?',
      options: ['Alpha', 'Beta'],
      origin: { ptyId: 'pty-test-1' },
      ...overrides.params
    }
  } as RelayRequest
}

const openSockets: Socket[] = []

function openPtyPresence(port: number, sessionId: string, ptyId: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      const lines = [
        `GET ${CONFIG.AGENT_RELAY.PRESENCE_ROUTE} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Connection: keep-alive',
        `${CONFIG.AGENT_RELAY.IDENTITY_HEADER}: app/main`,
        `${CONFIG.AGENT_RELAY.CWD_HEADER}: /Users/dev/app`,
        `${CONFIG.AGENT_RELAY.SESSION_HEADER}: ${sessionId}`,
        `${CONFIG.AGENT_RELAY.ORIGIN_HEADER}: ${JSON.stringify({ ptyId })}`,
        `${CONFIG.AGENT_RELAY.FACTS_HEADER}: ${JSON.stringify({ agent: 'claude-code', agentPid: 99999 })}`
      ]
      socket.write(lines.join('\r\n') + '\r\n\r\n')
    })
    openSockets.push(socket)
    socket.once('data', () => resolve(socket))
    socket.once('error', reject)
  })
}

beforeEach(() => {
  mockCapturePtyScreen.mockReset()
  mockWritePtyKeys.mockReset()
  mockWritePtyText.mockReset()
  mockWritePtyKeys.mockReturnValue(true)
  mockWritePtyText.mockReturnValue(true)
})

afterEach(() => {
  for (const socket of openSockets.splice(0)) socket.destroy()
  stopAgentRelayMcp()
})

describe('sendPickerAnswer on PTY origins', () => {
  it('sends arrow and enter keys via writePtyKeys for an option pick', async () => {
    mockCapturePtyScreen.mockReturnValue({
      text: '1. Alpha\n2. Beta',
      cols: 80,
      rows: 24,
      history: 0,
      alt: false,
      streamed: true
    })

    const request = makeAskRequest({ response: { answer: 'Beta' } })
    const transport = await sendPickerAnswer(request)

    expect(transport).toBe('tmux')
    expect(mockWritePtyKeys).toHaveBeenCalledWith('pty-test-1', [{ key: 'Down' }, { key: 'Enter' }])
    expect(mockWritePtyText).not.toHaveBeenCalled()
  })

  it('sends navigation keys and free-text answer via writePtyKeys and writePtyText', async () => {
    mockCapturePtyScreen.mockReturnValue({
      text: '1. Alpha\n2. Beta\n3. Type something.',
      cols: 80,
      rows: 24,
      history: 0,
      alt: false,
      streamed: true
    })

    const request = makeAskRequest({ response: { answer: 'custom answer' } })
    const transport = await sendPickerAnswer(request)

    expect(transport).toBe('tmux')
    expect(mockWritePtyKeys).toHaveBeenCalledWith('pty-test-1', [
      { key: 'Down' },
      { key: 'Down' },
      { key: 'Enter' }
    ])
    expect(mockWritePtyText).toHaveBeenCalledWith('pty-test-1', 'custom answer', true)
  })

  it('handles multi-question picker bursts on PTY origins', async () => {
    mockCapturePtyScreen
      .mockReturnValueOnce({
        text: 'Which color?\n1. Red\n2. Blue',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })
      .mockReturnValueOnce({
        text: 'Which size?\n1. Small\n2. Large',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })
      .mockReturnValueOnce({
        text: 'Which size?\n1. Small\n2. Large',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })
      .mockReturnValueOnce({
        text: 'Which size?\n1. Small\n2. Large',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })
      .mockReturnValueOnce({
        text: 'Which size?\n1. Small\n2. Large',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })
      .mockReturnValueOnce({
        text: 'Which size?\n1. Small\n2. Large',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })
      .mockReturnValue({
        text: 'Review\n1. Submit answers\n2. Cancel',
        cols: 80,
        rows: 24,
        history: 0,
        alt: false,
        streamed: true
      })

    const request = makeAskRequest({
      buffered: [
        { index: 0, answer: 'Blue' },
        { index: 1, answer: 'Small' }
      ],
      params: {
        origin: { ptyId: 'pty-test-1' },
        questions: [
          { question: 'Which color do you want?', options: ['Red', 'Blue'] },
          { question: 'Which size do you want?', options: ['Small', 'Large'] }
        ]
      }
    })

    const transport = await sendPickerAnswer(request)

    expect(transport).toBe('tmux')
    expect(mockWritePtyKeys).toHaveBeenNthCalledWith(1, 'pty-test-1', [
      { key: 'Down' },
      { key: 'Enter' }
    ])
    expect(mockWritePtyKeys).toHaveBeenNthCalledWith(2, 'pty-test-1', [{ key: 'Enter' }])
    expect(mockWritePtyKeys).toHaveBeenNthCalledWith(3, 'pty-test-1', [{ key: 'Enter' }])
  })
})

describe('hasRegisteredShim for PTY origins', () => {
  it('returns true for a registered origin.ptyId session', async () => {
    const port = ((await startAgentRelayMcp(0)) as { port: number }).port
    await openPtyPresence(port, 'session-pty-1', 'pty-test-1')

    expect(hasRegisteredShim('pty-test-1')).toBe(true)
    expect(hasRegisteredShim('pty-other-9')).toBe(false)
  })
})
