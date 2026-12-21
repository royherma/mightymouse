import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ signedIn: true, failure: '', callJev: vi.fn(), sessions: [] as unknown[], picks: {} as Record<string, number>, routing: true }))
vi.mock('../../actions/decide-transport', () => ({
  callJev: H.callJev,
  canDecide: async () => H.signedIn,
  warmJev: vi.fn(),
  takeDecideFailure: () => H.failure
}))
vi.mock('../../actions/engine', () => ({ prepareActions: async () => null, resolveActions: vi.fn() }))
vi.mock('../gemini-decision', () => ({ canGeminiDecide: () => false, callGeminiDecision: vi.fn() }))
vi.mock('../../agent-relay/mcp/http-listener', () => ({ liveAgentSessions: () => H.sessions }))
vi.mock('../../agent-relay/provider-state', () => ({ providerFacts: () => undefined }))
vi.mock('../../ipc/agent-relay', () => ({ rowName: (s: { stated?: string }) => s.stated }))
vi.mock('../../platform', () => ({ captureScreenshot: vi.fn(), context: { readFrontmostScreen: async () => null } }))
vi.mock('../../store/prefs', () => ({
  PREFS: { getVoiceRoutingAgents: () => true, getVoiceRoutingSkills: () => false, getVoiceRouting: () => H.routing }
}))
vi.mock('../../store/mighty', () => ({ MIGHTY: { listProjects: () => [] } }))
vi.mock('../new-agent-sink', () => ({ collectNewAgentSinks: () => [] }))
vi.mock('../skill-sinks', () => ({ collectSkillSinks: () => [] }))
vi.mock('../sinks', () => ({ collectSinks: async () => ({ sinks: [], frontmostSinkId: '', screen: null }) }))
vi.mock('../screenshot-attach', () => ({ findLastScreenshot: () => null }))
vi.mock('../routing-log', () => ({ appendRoutingDecision: vi.fn(), recentPickCounts: () => H.picks }))

import { routeVoiceNote } from '../route-voice'

const session = (id: string): unknown => ({ label: id, sessionId: id, cwd: '/nowhere/shop', since: Date.now(), facts: { pid: 1, repo: 'shop' } })

beforeEach(() => {
  Object.assign(H, { signedIn: true, failure: '', picks: {}, routing: true, sessions: [session('one'), session('two')] })
  H.callJev.mockReset().mockResolvedValue(null)
})

describe('when automatic matching fails, the note still gets a card to pick from by hand', () => {
  it('lists every agent, most-used first, says why, and never sends on its own', async () => {
    H.failure = 'Smart matching took too long.'
    H.picks = { 'agent:two': 4 }
    const route = await routeVoiceNote('r', 'fix the header')
    expect(route?.rankedHelpers.map((r) => r.sink.id)).toEqual(['agent:two', 'agent:one'])
    expect(route).toMatchObject({
      rankingNote: 'Smart matching took too long.',
      suggestedHelperId: '',
      autoSendEligible: false,
      submitNow: false,
      confident: false
    })
  })

  it('always has a reason to show, even when none was reported', async () => {
    expect((await routeVoiceNote('r', 'fix the header'))?.rankingNote).toBeTruthy()
  })

  it('signed out, asking for the card by hand shows it with a sign-in note and calls no server', async () => {
    H.signedIn = false
    const route = await routeVoiceNote('r', 'fix the header', false, true)
    expect(route?.rankedHelpers).toHaveLength(2)
    expect(route?.rankingNote).toMatch(/sign in/i)
    expect(H.callJev).not.toHaveBeenCalled()
  })

  it('signed out, a normal dictation is left alone', async () => {
    H.signedIn = false
    expect(await routeVoiceNote('r', 'fix the header')).toBeNull()
  })

  it('with nowhere to send it, there is no card', async () => {
    H.sessions = []
    expect(await routeVoiceNote('r', 'fix the header')).toBeNull()
  })
})
