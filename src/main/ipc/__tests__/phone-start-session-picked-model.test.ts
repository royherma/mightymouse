import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  started: [] as Array<Record<string, unknown>>,
  sent: [] as Array<Record<string, unknown>>,
  saved: null as unknown,
  savedFails: false,
  askedForSaved: 0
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
vi.mock('../phone-remote-chat', () => ({ projectImageBase64: () => undefined, modelEfforts: () => ({}), modelFavorites: () => [] }))
vi.mock('../phone-remote-share', () => ({ takeReplyImagePath: () => undefined }))
vi.mock('../agent-relay', () => ({
  startCodeSession: async (input: Record<string, unknown>) => {
    h.started.push(input)
    return { ok: true }
  }
}))
vi.mock('../../voice-routing/agent-models', () => ({
  agentReasoningEfforts: () => [],
  getAgentModel: async () => {
    h.askedForSaved++
    if (h.savedFails) throw new Error('models list failed')
    return h.saved
  },
  isModelHarness: (v: unknown) => v === 'claude' || v === 'codex' || v === 'opencode',
  listAgentModels: async () => [],
  setAgentModel: async () => true
}))

import { handleRelayStartSession } from '../phone-remote-ai'

async function start(fields: Record<string, unknown>): Promise<Record<string, unknown>> {
  handleRelayStartSession({ type: 'relayStartSession', requestId: 'r1', projectId: 'p1', text: 'fix login', ...fields } as never)
  for (let i = 0; i < 20 && h.started.length === 0; i++) await new Promise((r) => setTimeout(r, 0))
  expect(h.started).toHaveLength(1)
  return h.started[0]
}

beforeEach(() => {
  h.started = []
  h.sent = []
  h.saved = { harness: 'codex', model: 'gpt-5.5' }
  h.savedFails = false
  h.askedForSaved = 0
})

describe('phone/portal model picker sends harness:model', () => {
  it('a picked model starts that engine and model, without reading the saved choice', async () => {
    const input = await start({ model: 'claude:opus' })
    expect(input).toMatchObject({ harness: 'claude', model: 'opus' })
    expect(h.askedForSaved).toBe(0)
  })

  it('keeps every colon after the first as part of the model id', async () => {
    const input = await start({ model: 'opencode:openrouter:anthropic/claude-opus' })
    expect(input).toMatchObject({ harness: 'opencode', model: 'openrouter:anthropic/claude-opus' })
  })

  it('the picked model beats a harness the phone also named', async () => {
    const input = await start({ model: 'codex:gpt-5.5-mini', harness: 'claude' })
    expect(input).toMatchObject({ harness: 'codex', model: 'gpt-5.5-mini' })
  })

  it('an unknown engine, a blank model or a non-string falls back to the saved choice', async () => {
    for (const model of ['bogus:x', 'claude:', 'claude', 42]) {
      h.started = []
      const input = await start({ model })
      expect(input, String(model)).toMatchObject({ harness: 'codex', model: 'gpt-5.5' })
    }
  })
})
