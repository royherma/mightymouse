import { beforeEach, describe, expect, it, vi } from 'vitest'

const callJev = vi.hoisted(() => vi.fn())
vi.mock('../../actions/decide-transport', () => ({ callJev }))
vi.mock('../gemini-decision', () => ({ canGeminiDecide: () => false, callGeminiDecision: vi.fn() }))
vi.mock('../../agent-relay/mcp/http-listener', () => ({ liveAgentSessions: () => [] }))
vi.mock('../../agent-relay/provider-state', () => ({ providerFacts: () => undefined }))
vi.mock('../../ipc/agent-relay', () => ({ rowName: () => '' }))

import { rankSinks, type JevRanking } from '../jev-client'

const AGENTS = ['agent:a', 'agent:b'].map((id) => ({ id, label: id, description: id, kind: 'agent', project: 'app', session: {} }))

async function rank(helper: { confidence: unknown; a: number; b: number }, clear: number | null = 0.9): Promise<JevRanking> {
  callJev.mockResolvedValue({
    answers: {
      helper: { choice: 'agent:a', confidence: helper.confidence, probabilities: { 'agent:a': helper.a, 'agent:b': helper.b } },
      ...(clear === null ? {} : { has_clear_target: { noul: clear } })
    },
    latencyMs: 1,
    via: 'proxy',
    inputTokens: 1
  })
  return (await rankSinks('fix the login button', [], AGENTS, '', ''))!
}

beforeEach(() => {
  callJev.mockReset()
})

describe('a match is sent by itself only when it is sure', () => {
  it.each([
    ['sure, far ahead and clearly about one agent', { confidence: 0.7, a: 0.8, b: 0.2 }, 0.9, true],
    ['right on both limits', { confidence: 0.55, a: 0.5, b: 0.25 }, 0.9, true],
    ['just under the confidence limit', { confidence: 0.54, a: 0.9, b: 0.1 }, 0.9, false],
    ['sure, but a second agent is nearly as likely', { confidence: 0.9, a: 0.5, b: 0.4 }, 0.9, false],
    ['a vague remark with middling confidence', { confidence: 0.7, a: 0.8, b: 0.2 }, 0.2, false],
    ['a vague remark with very high confidence', { confidence: 0.8, a: 0.9, b: 0.1 }, 0.2, true],
    ['no word on whether the target is clear', { confidence: 0.7, a: 0.8, b: 0.2 }, null, false],
    ['a confidence that is not a number', { confidence: '0.99', a: 0.9, b: 0.1 }, 0.9, false]
  ])('%s', async (_case, helper, clear, sends) => {
    expect((await rank(helper, clear)).autoSendEligible).toBe(sends)
  })

  it('an agent that is not in my list is never the pick', async () => {
    callJev.mockResolvedValue({ answers: { helper: { choice: 'agent:gone', confidence: 1, probabilities: { 'agent:gone': 1 } } }, latencyMs: 1, via: 'proxy', inputTokens: 1 })
    expect((await rankSinks('hi', [], AGENTS, '', ''))!.helperSinkId).toBe('')
  })
})
