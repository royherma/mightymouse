import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PROJECT_SEND_ROUTE_QUESTIONS, SEND_ROUTE_QUESTIONS, sendRouteOf } from '../../shared/talk'

const callJev = vi.hoisted(() => vi.fn())
vi.mock('../actions/decide-transport', () => ({ callJev }))
vi.mock('../voice-routing/jev-client', () => ({ JEV_CONFIDENCE_FLOOR: 0.5 }))

import { askSendRoute, pickSendRouteFor } from '../send-route'

const answer = (agent: number | undefined, chat: number | undefined, confidence: number) => ({
  send_route: { probabilities: { ...(agent === undefined ? {} : { agent }), ...(chat === undefined ? {} : { chat }) }, confidence }
})
const decided = (agent: number, chat: number, confidence: number) => ({ answers: answer(agent, chat, confidence) })

beforeEach(() => {
  callJev.mockReset()
})

describe('sendRouteOf', () => {
  it('picks agent only when agent beats chat and the confidence clears the floor', () => {
    expect(sendRouteOf(answer(0.8, 0.2, 0.9), 0.5)).toBe('agent')
    expect(sendRouteOf(answer(0.8, 0.2, 0.3), 0.5)).toBe('chat')
    expect(sendRouteOf(answer(0.2, 0.8, 0.9), 0.5)).toBe('chat')
  })

  it('a tie goes to chat', () => {
    expect(sendRouteOf(answer(0.5, 0.5, 0.9), 0)).toBe('chat')
  })

  it('reads a missing side as zero', () => {
    expect(sendRouteOf(answer(0.6, undefined, 0.9), 0.5)).toBe('agent')
    expect(sendRouteOf(answer(undefined, 0.6, 0.9), 0.5)).toBe('chat')
  })

  it('returns null when the answer has no chat or agent probability', () => {
    expect(sendRouteOf({}, 0)).toBeNull()
    expect(sendRouteOf({ send_route: { probabilities: { other: 1 }, confidence: 1 } }, 0)).toBeNull()
    expect(sendRouteOf({ send_route: { probabilities: { agent: 'high', chat: Number.NaN }, confidence: 1 } }, 0)).toBeNull()
  })

  it('a non-numeric confidence counts as zero', () => {
    expect(sendRouteOf({ send_route: { probabilities: { agent: 0.9, chat: 0.1 }, confidence: '0.9' } }, 0.5)).toBe('chat')
    expect(sendRouteOf({ send_route: { probabilities: { agent: 0.9, chat: 0.1 }, confidence: '0.9' } }, 0)).toBe('agent')
  })
})

describe('askSendRoute', () => {
  it('in a project asks the project question and takes a low-confidence agent lean (c71e9f236)', async () => {
    callJev.mockResolvedValue(decided(0.55, 0.45, 0.1))
    expect(await askSendRoute('  the checkout is broken again  ', true)).toBe('agent')
    expect(callJev.mock.calls[0][0]).toEqual({
      state: { payload: 'the checkout is broken again' },
      questions: PROJECT_SEND_ROUTE_QUESTIONS
    })
  })

  it('with no project asks the general question and keeps the confidence floor', async () => {
    callJev.mockResolvedValue(decided(0.55, 0.45, 0.1))
    expect(await askSendRoute('fix the build', false)).toBe('chat')
    expect(callJev.mock.calls[0][0].questions).toBe(SEND_ROUTE_QUESTIONS)
  })

  it('a project message the model calls general still goes to chat', async () => {
    callJev.mockResolvedValue(decided(0.1, 0.9, 0.95))
    expect(await askSendRoute('what is a monad', true)).toBe('chat')
  })

  it('no decision (signed out, unreachable, unreadable) falls back to agent in a project, chat outside', async () => {
    callJev.mockResolvedValue(null)
    expect(await askSendRoute('hi', true)).toBe('agent')
    expect(await askSendRoute('hi', false)).toBe('chat')
    callJev.mockResolvedValue({ answers: {} })
    expect(await askSendRoute('hi', true)).toBe('agent')
    expect(await askSendRoute('hi', false)).toBe('chat')
  })
})

describe('pickSendRouteFor', () => {
  it('on-device and unknown backends always chat and never call the decision service', async () => {
    callJev.mockResolvedValue(decided(0.99, 0.01, 0.99))
    expect(await pickSendRouteFor('fix it', 'local', true)).toBe('chat')
    expect(await pickSendRouteFor('fix it', 'mlx', true)).toBe('chat')
    expect(await pickSendRouteFor('fix it', undefined, true)).toBe('chat')
    expect(callJev).not.toHaveBeenCalled()
  })

  it('a cloud backend asks the decision service', async () => {
    callJev.mockResolvedValue(decided(0.9, 0.1, 0.9))
    expect(await pickSendRouteFor('fix it', 'claude', false)).toBe('agent')
    expect(callJev).toHaveBeenCalledTimes(1)
  })

  it('a thrown decision call falls back to agent in a project, chat outside', async () => {
    callJev.mockRejectedValue(new Error('net down'))
    expect(await pickSendRouteFor('fix it', 'claude', true)).toBe('agent')
    expect(await pickSendRouteFor('fix it', 'claude', false)).toBe('chat')
  })
})
