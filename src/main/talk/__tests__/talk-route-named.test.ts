import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ agents: [] as unknown[], fresh: [] as unknown[] }))

vi.mock('../../store/mighty', () => ({ MIGHTY: { listProjects: () => [] } }))
vi.mock('../../voice-routing/jev-client', () => ({ rankSinks: vi.fn(), JEV_CONFIDENCE_FLOOR: 0.5 }))
vi.mock('../../voice-routing/agent-sinks', () => ({ collectAgentSinks: () => h.agents }))
vi.mock('../../voice-routing/new-agent-sink', () => ({ collectNewAgentSinks: () => h.fresh }))
vi.mock('../../voice-routing/screen-context', () => ({
  readScreenContext: async () => null,
  forRanking: () => '',
  forDelivery: () => ''
}))
vi.mock('../../actions/decide-transport', () => ({ warmJev: () => {}, canDecide: async () => false }))
vi.mock('../../ipc/phone-remote-chat', () => ({
  projectImageBase64: () => undefined,
  warmProjectImages: async () => {}
}))

const { routeTalk } = await import('../talk-route')

const agent = (id: string, project: string, label: string) => ({
  kind: 'agent', id, project, label, branch: '', activity: '', session: { cwd: `/p/${project}` }
})
const fresh = (id: string, project: string) => ({ kind: 'new-agent', id, project, label: project, cwd: `/p/${project}` })

const offered = async (text: string, onlyIfNamed = true): Promise<string[]> => [...(await routeTalk(text, onlyIfNamed)).sinks.keys()]

beforeEach(() => {
  h.agents = [agent('a1', 'billing-api', 'Fix invoices'), agent('a2', 'ui', 'ui')]
  h.fresh = [fresh('n1', 'Docs Site')]
})

describe('routeTalk for voice: an agent only gets the words when named', () => {
  it('offers no agent for a request about the screen', async () => {
    expect(await offered('open Safari and find the weather')).toEqual([])
  })

  it.each(['ask Claude to run the tests', 'tell the agent to stop', 'have Codex review it', 'open a terminal there'])(
    'offers every agent when %j names one by kind',
    async (said) => {
      expect(await offered(said)).toEqual(['a1', 'a2', 'n1'])
    }
  )

  it('offers only the agent whose project was said', async () => {
    expect(await offered('in Billing-API add a retry')).toEqual(['a1'])
    expect(await offered('update the docs site readme')).toEqual(['n1'])
  })

  it("offers the agent whose task title was said", async () => {
    expect(await offered('the fix invoices one should use cents')).toEqual(['a1'])
  })

  it('ignores names shorter than 3 letters, which match inside any word', async () => {
    expect(await offered('build me a quick guide')).toEqual([])
  })

  it('typed text still sees every agent', async () => {
    expect(await offered('open Safari', false)).toEqual(['a1', 'a2', 'n1'])
  })
})
