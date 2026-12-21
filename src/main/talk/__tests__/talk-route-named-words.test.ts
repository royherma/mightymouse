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
  h.agents = [agent('a1', 'web', 'Landing page')]
  h.fresh = []
})

describe('routeTalk for voice: words that only look like an agent name', () => {
  it('"move the cursor" is about the pointer, not the Cursor app', async () => {
    expect(await offered('move the cursor to the top of the page')).toEqual([])
  })

  it('a project called "web" is not named by "website"', async () => {
    expect(await offered('open the website in a new tab')).toEqual([])
  })
})

describe('routeTalk for voice: real agent and project names still count', () => {
  it('"ask cursor to fix it" names the agent', async () => {
    expect(await offered('ask cursor to fix the login bug')).toEqual(['a1'])
  })

  it('"the web project" names the project', async () => {
    expect(await offered('in the web project, fix the header')).toEqual(['a1'])
  })
})
