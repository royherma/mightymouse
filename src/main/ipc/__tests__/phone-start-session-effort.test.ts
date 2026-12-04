import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  started: [] as Array<Record<string, unknown>>,
  sent: [] as Array<Record<string, unknown>>,
  saved: null as unknown,
  efforts: {} as Record<string, string>,
  supported: [] as string[],
  startThrows: false
}))

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: { handle: () => {} } }))
vi.mock('../../store/mighty', () => ({
  onProjectsWritten: () => {},
  MIGHTY: { listProjects: () => [{ id: 'p1', name: 'MightyMouse', repoFolder: '/tmp/mm' }] }
}))
vi.mock('../../phone-remote/server', () => ({
  sendToPhone: (msg: Record<string, unknown>) => h.sent.push(msg)
}))
vi.mock('../../phone-remote/relay-http', () => ({ transcriptMedia: () => [], transcriptSession: () => undefined }))
vi.mock('../../agent-relay/session-checklist', () => ({ readSessionChecklist: () => null }))
vi.mock('../../agent-relay/session-transcript', () => ({
  readRunningHelpers: () => [],
  readSessionTools: () => [],
  readSessionTranscript: () => []
}))
vi.mock('../../agent-relay/project-ideas', () => ({ projectIdeas: async () => null }))
vi.mock('../mcp-connections', () => ({ listMcpConnections: async () => [] }))
vi.mock('../phone-remote-chat', () => ({ projectImageBase64: () => undefined, modelEfforts: () => h.efforts, modelFavorites: () => [] }))
vi.mock('../phone-remote-share', () => ({ takeReplyImagePath: () => undefined }))
vi.mock('../agent-relay', () => ({
  startCodeSession: async (input: Record<string, unknown>) => {
    if (h.startThrows) throw new Error('spawn failed')
    h.started.push(input)
    return { ok: true }
  }
}))
vi.mock('../../voice-routing/agent-models', () => ({
  agentReasoningEfforts: () => h.supported,
  getAgentModel: async () => h.saved,
  isModelHarness: (x: string) => x === 'claude' || x === 'codex',
  listAgentModels: async () => [],
  setAgentModel: async () => true
}))

import { handleRelayStartSession } from '../phone-remote-ai'

async function settle(done: () => boolean): Promise<void> {
  for (let i = 0; i < 20 && !done(); i++) await new Promise((r) => setTimeout(r, 0))
}

async function start(extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  handleRelayStartSession({ type: 'relayStartSession', requestId: 'r1', projectId: 'p1', text: 'fix login', ...extra } as never)
  await settle(() => h.started.length > 0)
  expect(h.started).toHaveLength(1)
  return h.started[0]
}

beforeEach(() => {
  h.started = []
  h.sent = []
  h.saved = { harness: 'claude', model: 'opus' }
  h.efforts = {}
  h.supported = ['low', 'medium', 'high', 'xhigh', 'max']
  h.startThrows = false
})

describe('phone-started code session uses the effort saved for its model', () => {
  it('passes the effort the user picked for the saved model', async () => {
    h.efforts = { 'claude:opus': 'xhigh', 'codex:gpt-5.5': 'low' }
    expect((await start()).effort).toBe('xhigh')
  })

  it('drops an effort the model no longer supports', async () => {
    h.efforts = { 'claude:opus': 'minimal' }
    expect((await start()).effort).toBeUndefined()
  })

  it("leaves 'default' and junk values to the CLI", async () => {
    h.efforts = { 'claude:opus': 'default' }
    expect((await start()).effort).toBeUndefined()
    h.started = []
    h.efforts = { 'claude:opus': 'turbo' }
    expect((await start()).effort).toBeUndefined()
  })

  it('an engine the phone names starts without the saved effort', async () => {
    h.efforts = { 'claude:opus': 'high', 'codex:': 'high' }
    expect((await start({ harness: 'codex' })).effort).toBeUndefined()
  })

  it('a model the phone picks uses that model’s saved effort', async () => {
    h.efforts = { 'claude:opus': 'high', 'codex:gpt-5.5': 'medium' }
    expect(await start({ model: 'codex:gpt-5.5' })).toMatchObject({ harness: 'codex', model: 'gpt-5.5', effort: 'medium' })
  })
})

describe('phone start when the computer throws', () => {
  it('answers the phone with a failure instead of leaving it spinning', async () => {
    h.startThrows = true
    handleRelayStartSession({ type: 'relayStartSession', requestId: 'r9', projectId: 'p1', text: 'fix login' } as never)
    await settle(() => h.sent.length > 0)
    expect(h.sent).toEqual([expect.objectContaining({ type: 'relaySessionStarted', requestId: 'r9', ok: false })])
    expect(String(h.sent[0].reason)).not.toBe('')
  })
})
