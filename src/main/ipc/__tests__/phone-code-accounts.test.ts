import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanLogin } from '../../../shared/plan-logins'

const h = vi.hoisted(() => ({ root: '', sent: [] as Array<Record<string, unknown>> }))

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: { handle: () => {} } }))
vi.mock('../../store/paths', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../store/paths')>()
  return { ...real, PATHS: new Proxy(real.PATHS, { get: (t, k) => (k === 'ROOT' ? h.root : t[k as keyof typeof t]) }) }
})
vi.mock('../../platform', () => ({ shell: { env: () => ({}) }, resolveBinary: () => null, clearBinaryCache: () => {} }))
vi.mock('../../backend/adapters', () => ({ BACKENDS: {} }))
vi.mock('../../store/mighty', () => ({ onProjectsWritten: () => {}, MIGHTY: { listProjects: () => [] } }))
vi.mock('../../phone-remote/server', () => ({ sendToPhone: (msg: Record<string, unknown>) => h.sent.push(msg) }))
vi.mock('../../phone-remote/relay-http', () => ({ transcriptMedia: () => [], transcriptSession: () => undefined }))
vi.mock('../../agent-relay/session-checklist', () => ({ readSessionChecklist: () => null }))
vi.mock('../../agent-relay/session-transcript', () => ({ readRunningHelpers: () => [], readSessionTools: () => [], readSessionTranscript: () => [] }))
vi.mock('../../agent-relay/project-ideas', () => ({ projectIdeas: async () => null }))
vi.mock('../mcp-connections', () => ({ listMcpConnections: async () => [] }))
vi.mock('../phone-remote-chat', () => ({ projectImageBase64: () => undefined, modelEfforts: () => ({}), modelFavorites: () => [] }))
vi.mock('../phone-remote-share', () => ({ takeReplyImagePath: () => undefined }))
vi.mock('../agent-relay', () => ({ startCodeSession: async () => ({ ok: true }) }))
vi.mock('../../voice-routing/agent-models', () => ({
  agentReasoningEfforts: () => [],
  getAgentModel: async () => null,
  isModelHarness: () => true,
  listAgentModels: async () => [],
  setAgentModel: async () => true
}))

const login = (id: string, over: Partial<PlanLogin> = {}): PlanLogin => ({
  id, backend: 'claude', email: `${id}@example.com`, plan: 'max', dir: `/logins/${id}`, windows: [], checkedAt: null, limitedUntil: null, ...over
})

type Wire = { accounts?: Record<string, Array<{ id: string; label: string }>>; accountPicks?: Record<string, string> }
async function phone(saved: PlanLogin[]): Promise<{ ai: typeof import('../phone-remote-ai'); last: () => Wire }> {
  writeFileSync(join(h.root, 'plan-logins.json'), JSON.stringify(saved))
  vi.resetModules()
  return { ai: await import('../phone-remote-ai'), last: () => h.sent.at(-1) as Wire }
}

beforeEach(() => {
  h.root = mkdtempSync(join(tmpdir(), 'mm-phone-accounts-'))
  h.sent = []
})

describe('switching which paid plan an agent uses, from the phone', () => {
  it('offers accounts only for a provider with two or more', async () => {
    const { ai, last } = await phone([login('home', { dir: null }), login('work'), login('solo', { backend: 'codex', dir: null })])
    await ai.handleCodeGetModels()
    expect(Object.keys(last().accounts ?? {})).toEqual(['claude'])
    expect(last().accounts?.claude.map((a) => a.id)).toEqual(['home', 'work'])
  })

  it('sends no account list when every provider has one login', async () => {
    const { ai, last } = await phone([login('home', { dir: null })])
    await ai.handleCodeGetModels()
    expect(last().accounts).toBeUndefined()
  })

  it('picking an account sticks and is sent back as the current one', async () => {
    const { ai, last } = await phone([login('home', { dir: null }), login('work')])
    await ai.handleCodeGetModels()
    expect(last().accountPicks?.claude).toBe('home')
    await ai.handleCodeSetAccount('claude', 'work')
    expect(last().accountPicks?.claude).toBe('work')
  })

  it('an account that is not on this computer, or belongs to another provider, changes nothing', async () => {
    const { ai, last } = await phone([login('home', { dir: null }), login('work'), login('gpt', { backend: 'codex' })])
    await ai.handleCodeSetAccount('claude', 'stranger')
    expect(last().accountPicks?.claude).toBe('home')
    await ai.handleCodeSetAccount('claude', 'gpt')
    expect(last().accountPicks?.claude).toBe('home')
    const sent = h.sent.length
    await ai.handleCodeSetAccount('antigravity', 'work')
    expect(h.sent).toHaveLength(sent)
  })
})

describe('every account the phone offers can be told apart and picked', () => {
  it('two logins with the same name at different domains get different labels', async () => {
    const { ai, last } = await phone([login('a', { email: 'ada@example.com', dir: null }), login('b', { email: 'ada@studio.com' })])
    await ai.handleCodeGetModels()
    const labels = last().accounts?.claude.map((a) => a.label) ?? []
    expect(labels).toHaveLength(2)
    expect(new Set(labels).size).toBe(2)
  })

  it('a login slot nobody is signed in to is not offered', async () => {
    const { ai, last } = await phone([login('work')])
    await ai.handleCodeGetModels()
    expect(last().accounts).toBeUndefined()
  })

  it('a login the user removed is not offered', async () => {
    const { ai, last } = await phone([login('main', { dir: null, paused: true }), login('work'), login('home')])
    await ai.handleCodeGetModels()
    expect(last().accounts?.claude.map((a) => a.id)).toEqual(['work', 'home'])
  })
})
