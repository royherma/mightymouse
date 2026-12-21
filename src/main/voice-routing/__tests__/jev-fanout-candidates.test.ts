import { beforeEach, describe, expect, it, vi } from 'vitest'

const callJev = vi.hoisted(() => vi.fn())
vi.mock('../../actions/decide-transport', () => ({ callJev }))
vi.mock('../gemini-decision', () => ({ canGeminiDecide: () => false, callGeminiDecision: vi.fn() }))
vi.mock('../../agent-relay/mcp/http-listener', () => ({ liveAgentSessions: () => [] }))
vi.mock('../../agent-relay/provider-state', () => ({ providerFacts: () => undefined }))
vi.mock('../../ipc/agent-relay', () => ({ rowName: () => '' }))

import { rankSinks } from '../jev-client'

type Sink = { id: string; label: string; description: string; kind: string; project: string; session: object }
const agent = (project: string, n: number, description = `routine chores ${n}`): Sink => ({
  id: `agent:${project}-${n}`,
  label: `${project} agent ${n}`,
  description,
  kind: 'agent',
  project,
  session: {}
})

type Question = { criteria: Record<string, string> }
async function askedQuestions(
  transcript: string,
  helpers: Sink[],
  pageOwner: { sinkId: string; phrase: string } | null = null
): Promise<Record<string, Question>> {
  callJev.mockResolvedValue({ answers: {}, latencyMs: 1, via: 'proxy', inputTokens: 1 })
  await rankSinks(transcript, [], helpers, '', '', undefined, undefined, undefined, pageOwner)
  const body = callJev.mock.calls[0][0] as { questions: Record<string, Question> }
  return body.questions
}

const agentsQuestion = (questions: Record<string, Question>, slugPart: string): Question => {
  const key = Object.keys(questions).find((k) => k.startsWith('agents_in_') && k.includes(slugPart))
  expect(key).toBeDefined()
  return questions[key!]
}

beforeEach(() => {
  callJev.mockReset()
})

describe('voice routing asks about at most 12 agents per project, keeping the likely ones', () => {
  const big = Array.from({ length: 20 }, (_, i) => agent('bigapp', i))
  const other = [agent('side', 0), agent('side', 1)]

  it('lists every agent when a project has 12 or fewer', async () => {
    const q = await askedQuestions('fix the thing', [...big.slice(0, 12), ...other])
    expect(Object.keys(agentsQuestion(q, 'bigapp').criteria)).toHaveLength(12)
  })

  it('trims a 20-agent project to 12, keeping the first ones when nothing in the text matches', async () => {
    const ids = Object.keys(agentsQuestion(await askedQuestions('hmm okay', [...big, ...other]), 'bigapp').criteria)
    expect(ids).toEqual(big.slice(0, 12).map((s) => s.id))
  })

  it('always keeps the agent that owns the page on screen, even when it is listed last', async () => {
    const owner = big[19]
    const q = await askedQuestions('change this here', [...big, ...other], { sinkId: owner.id, phrase: 'localhost:5173' })
    const ids = Object.keys(agentsQuestion(q, 'bigapp').criteria)
    expect(ids).toHaveLength(12)
    expect(ids[0]).toBe(owner.id)
  })

  it('keeps an agent whose work matches words in the dictation', async () => {
    const helpers = big.map((s, i) => (i === 17 ? { ...s, description: 'reworking the checkout payment form' } : s))
    const ids = Object.keys(agentsQuestion(await askedQuestions('the checkout button is broken', [...helpers, ...other]), 'bigapp').criteria)
    expect(ids).toContain(big[17].id)
  })

  it('ignores filler words, so "please" does not promote an agent that happens to say it', async () => {
    const helpers = big.map((s, i) => (i === 18 ? { ...s, description: 'please wait' } : s))
    const ids = Object.keys(agentsQuestion(await askedQuestions('please', [...helpers, ...other]), 'bigapp').criteria)
    expect(ids).not.toContain(big[18].id)
  })

  it('marks the project that owns the page so "here" can resolve to it', async () => {
    const q = await askedQuestions('make it blue here', [...big, ...other], { sinkId: other[1].id, phrase: 'localhost:3000' })
    const projects = q.project.criteria
    const marked = Object.entries(projects).filter(([, d]) => d.startsWith('[OWNS PAGE ON SCREEN]'))
    expect(marked).toHaveLength(1)
    expect(marked[0][0]).toContain('side')
  })
})
