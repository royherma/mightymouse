import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ callJev: vi.fn(), sessions: [] as unknown[], home: '', screen: null as unknown }))
vi.mock('node:os', async (orig) => ({ ...(await orig<typeof import('node:os')>()), homedir: () => H.home }))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => H.home }))
vi.mock('../../actions/decide-transport', () => ({ callJev: H.callJev, canDecide: async () => true, warmJev: vi.fn() }))
vi.mock('../../actions/engine', () => ({ prepareActions: async () => null, resolveActions: vi.fn() }))
vi.mock('../gemini-decision', () => ({ canGeminiDecide: () => false, callGeminiDecision: vi.fn() }))
vi.mock('../../agent-relay/mcp/http-listener', () => ({ liveAgentSessions: () => H.sessions }))
vi.mock('../../agent-relay/provider-state', () => ({ providerFacts: () => undefined }))
vi.mock('../../ipc/agent-relay', () => ({ rowName: (s: { stated?: string }) => s.stated }))
vi.mock('../../platform', () => ({ captureScreenshot: vi.fn(), context: { readFrontmostScreen: async () => H.screen } }))
vi.mock('../../store/prefs', () => ({ PREFS: { getVoiceRoutingAgents: () => true, getVoiceRoutingSkills: () => false, getVoiceRouting: () => true } }))
vi.mock('../../store/mighty', () => ({ MIGHTY: { listProjects: () => [] } }))
vi.mock('../new-agent-sink', () => ({ collectNewAgentSinks: () => [] }))
vi.mock('../skill-sinks', () => ({ collectSkillSinks: () => [] }))
vi.mock('../sinks', () => ({ collectSinks: vi.fn() }))
vi.mock('../screenshot-attach', () => ({ findLastScreenshot: () => null }))
vi.mock('../routing-log', () => ({ appendRoutingDecision: vi.fn(), recentPickCounts: () => ({}) }))

const session = (id: string, repo: string): unknown => ({ label: id, sessionId: id, cwd: `/nowhere/${repo}`, since: Date.now(), facts: { pid: 1, repo } })
const answer = (answers: Record<string, unknown>): void => void H.callJev.mockResolvedValue({ answers, latencyMs: 1, via: 'proxy', inputTokens: 1 })

beforeEach(() => {
  H.home = mkdtempSync(join(tmpdir(), 'mm-route-'))
  H.screen = null
  vi.resetModules()
})

it('a coin flip between two projects is not sent just because the winner has only one agent', async () => {
  H.sessions = [session('shop-1', 'shop'), session('blog-1', 'blog')]
  answer({
    project: { choice: 'shop', confidence: 0.05, probabilities: { shop: 0.51, blog: 0.49 } },
    agents_in_shop: { choice: 'agent:shop-1', confidence: 1, probabilities: { 'agent:shop-1': 1 } },
    agents_in_blog: { choice: 'agent:blog-1', confidence: 1, probabilities: { 'agent:blog-1': 1 } },
    has_clear_target: { noul: 0.1 }
  })
  const { routeVoiceNote } = await import('../route-voice')
  expect((await routeVoiceNote('r', 'looks good, ship it'))!.autoSendEligible).toBe(false)
})

it('a vague remark is not sent to an agent because it once wrote a word from the tab title', async () => {
  H.sessions = [session('shop-1', 'shop'), session('shop-2', 'shop')]
  H.screen = { bundleId: 'com.google.Chrome', appName: 'Google Chrome', title: 'Inbox (3) - Gmail', url: '' }
  const folder = join(H.home, '.claude', 'projects', '-nowhere-shop')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'shop-2.jsonl'), '{"type":"assistant","timestamp":"2026-12-14T01:00:00Z","message":"Added an inbox icon to the menu"}\n')
  answer({
    helper: { choice: 'agent:shop-1', confidence: 0.1, probabilities: { 'agent:shop-1': 0.51, 'agent:shop-2': 0.49 } },
    has_clear_target: { noul: 0.1 }
  })
  const { routeVoiceNote } = await import('../route-voice')
  const route = (await routeVoiceNote('r', 'looks good, send it to Sam'))!
  expect({ sends: route.autoSendEligible, to: route.suggestedHelperId }).toMatchObject({ sends: false })
})
