import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSession } from '../../agent-relay/mcp/http-listener'

interface Run {
  fast?: boolean
  onDone: (result: string | null, code: number, stdout: string, stderr: string) => void
}
const h = vi.hoisted(() => ({
  runs: [] as unknown[],
  session: undefined as unknown,
  pane: '',
  turns: [] as { role: string; text: string; at: number }[]
}))

vi.mock('electron', () => {
  const stub: Record<string, unknown> = new Proxy({}, { get: () => () => stub })
  return {
    default: stub,
    nativeImage: stub,
    app: { getPath: () => '/tmp', isPackaged: false, on: () => {}, getVersion: () => '0' },
    ipcMain: { handle: () => {}, on: () => {} },
    BrowserWindow: class {},
    screen: stub,
    shell: stub,
    systemPreferences: stub,
    nativeTheme: stub,
    Menu: stub,
    Tray: class {},
    clipboard: stub,
    globalShortcut: stub,
    powerMonitor: stub,
    Notification: class {}
  }
})
vi.mock('../../phone-remote/server', () => ({ sendToPhone: () => {} }))
vi.mock('../../agent-relay/picker-keys', () => ({
  sendPaneText: async () => 'tmux',
  sendPaneKeys: async () => true,
  capturePaneTail: async () => h.pane
}))
vi.mock('../../agent-relay/session-control', () => ({
  resolveSessionRef: () => h.session,
  startSessionWrap: () => {}
}))
vi.mock('../../agent-relay/session-transcript', () => ({ readSessionTranscript: () => h.turns }))
vi.mock('../../backend/runner', () => ({
  abortRun: () => {},
  resolveRunModel: () => '',
  runBackend: async (opts: unknown) => void h.runs.push(opts)
}))

import { tactileSuggestForSession } from '../phone-remote-chat'

const runs = h.runs as Run[]
const AI = JSON.stringify([
  { emoji: '🧪', label: 'Test the parser', sendText: 'Run parser.test.ts', chargeable: false }
])
let n = 0

beforeEach(() => {
  runs.length = 0
  h.pane = ''
  h.session = {
    label: 'proj',
    sessionId: `s-${++n}`,
    since: 1,
    origin: { tmuxPane: '%1' }
  } as unknown as AgentSession
  h.turns = [{ role: 'agent', text: 'Refactored the parser and pushed.', at: 10 }]
})

async function startRun(at = 1): Promise<Run> {
  await vi.waitFor(() => expect(runs).toHaveLength(at))
  return runs[at - 1]
}

describe('tactileSuggestForSession spends a model call only when it has to', () => {
  it('two windows asking at once share one call, and the answer is reused after', async () => {
    const both = Promise.all([
      tactileSuggestForSession('proj', 'grid'),
      tactileSuggestForSession('proj', 'grid')
    ])
    ;(await startRun()).onDone(AI, 0, '', '')
    const [a, b] = await both
    expect(a.primary.map((p) => p.sendText)).toEqual(['Run parser.test.ts'])
    expect(b).toEqual(a)
    expect(await tactileSuggestForSession('proj', 'grid')).toEqual(a)
    expect(runs).toHaveLength(1)
    expect(runs[0].fast).toBe(true)
  })

  it('a new agent reply asks again instead of showing the old moves', async () => {
    const first = tactileSuggestForSession('proj', 'grid')
    ;(await startRun()).onDone(AI, 0, '', '')
    await first
    h.turns = [...h.turns, { role: 'agent', text: 'Updated the lexer too.', at: 20 }]
    const second = tactileSuggestForSession('proj', 'grid')
    ;(await startRun(2)).onDone('[]', 0, '', '')
    expect((await second).primary).toEqual([])
  })

  it('a failed call is not remembered as the answer', async () => {
    const first = tactileSuggestForSession('proj', 'grid')
    ;(await startRun()).onDone(null, 1, '', 'offline')
    expect((await first).source).toBe('deterministic')
    const retry = tactileSuggestForSession('proj', 'grid')
    ;(await startRun(2)).onDone(AI, 0, '', '')
    expect((await retry).source).toBe('ai')
  })

  it('never calls for the instant poll, a permission prompt, or a session that is gone', async () => {
    await tactileSuggestForSession('proj', 'grid', { instant: true })
    h.pane = 'Do you want to proceed? (y/n)'
    expect((await tactileSuggestForSession('proj', 'grid')).phase).toBe('permission_prompt')
    h.session = undefined
    expect((await tactileSuggestForSession('proj', 'grid')).phase).toBe('fresh_empty')
    expect(runs).toHaveLength(0)
  })

  it('skips AI suggestions mid-turn after the user sends and before the agent replies', async () => {
    h.turns = [
      { role: 'agent', text: 'Refactored the parser and pushed.', at: 10 },
      { role: 'you', text: 'Also add a test for empty input', at: 20 }
    ]
    const res = await tactileSuggestForSession('proj', 'grid')
    expect(res.phase).toBe('working_early')
    expect(res.source).toBe('deterministic')
    expect(res.primary).toEqual([])
    expect(runs).toHaveLength(0)
  })
})
