import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ token: 'jwt', fetch: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: h.fetch } }))
vi.mock('../../supabase', () => ({
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: h.token ? { access_token: h.token } : null } }) } })
}))

import { callJev, fitDecideBody, takeDecideFailure, type DecideBody } from '../decide-transport'

const WORKER_MAX_BYTES = 64 * 1024
const WORKER_MAX_QUESTIONS = 60
const bytes = (b: DecideBody): number => Buffer.byteLength(JSON.stringify(b), 'utf8')
const criteriaOf = (b: DecideBody, key: string): Record<string, string> =>
  (b.questions[key] as { criteria: Record<string, string> }).criteria

function manyProjects(projects: number, agentsEach: number, description: string): Record<string, unknown> {
  const slugs = Array.from({ length: projects }, (_, i) => `repo${i}`)
  return {
    send_now: { type: 'noul', instructions: 'ready?' },
    project: { type: 'choice', criteria: Object.fromEntries(slugs.map((s) => [s, `${s} ${description}`])) },
    ...Object.fromEntries(
      slugs.map((s) => [
        `agents_in_${s}`,
        { type: 'choice', criteria: Object.fromEntries(Array.from({ length: agentsEach }, (_, i) => [`agent:${s}-${i}`, description])) }
      ])
    )
  }
}

describe('fitDecideBody keeps a voice note under what the decide server accepts', () => {
  it('leaves a request that already fits alone', () => {
    const body = { state: { payload: 'fix the login' }, questions: manyProjects(3, 2, 'short') }
    expect(fitDecideBody(body)).toBe(body)
  })

  it('with 70 projects open, never offers a project whose agents question was dropped', () => {
    const fitted = fitDecideBody({ state: { payload: 'hi' }, questions: manyProjects(70, 1, 'x') })
    expect(Object.keys(fitted.questions).length).toBeLessThanOrEqual(WORKER_MAX_QUESTIONS)
    const offered = Object.keys(criteriaOf(fitted, 'project'))
    expect(offered.length).toBeGreaterThan(0)
    for (const slug of offered) expect(fitted.questions).toHaveProperty(`agents_in_${slug}`)
    expect(fitted.questions).toHaveProperty('send_now')
  })

  it('fits 50 busy projects with long, non-English descriptions', () => {
    const fitted = fitDecideBody({ state: { payload: 'hi' }, questions: manyProjects(50, 10, 'תיקון באג במסך הכניסה '.repeat(20)) })
    expect(bytes(fitted)).toBeLessThanOrEqual(WORKER_MAX_BYTES)
    expect(Object.keys(criteriaOf(fitted, 'agents_in_repo0')).length).toBeGreaterThan(1)
  })

  it('a very long dictation keeps its start and its end, where the destination is usually named', () => {
    const payload = `tell the shop agent ${'blah '.repeat(20_000)}and then deploy it`
    const fitted = fitDecideBody({ state: { payload }, questions: manyProjects(2, 1, 'x') })
    expect(bytes(fitted)).toBeLessThanOrEqual(WORKER_MAX_BYTES)
    expect(fitted.state.payload).toMatch(/^tell the shop agent/)
    expect(fitted.state.payload).toMatch(/and then deploy it$/)
  })

  it('does not change the caller\'s own request', () => {
    const body = { state: { payload: 'a'.repeat(90_000), recent_screens: ['x'] }, questions: manyProjects(70, 1, 'x') }
    const before = JSON.stringify(body)
    fitDecideBody(body)
    expect(JSON.stringify(body)).toBe(before)
  })
})

describe('callJev says why matching failed, in words, once', () => {
  beforeEach(() => {
    h.token = 'jwt'
    h.fetch.mockReset()
    takeDecideFailure()
  })

  it.each([
    [401, /sign in/i],
    [413, /too many/i],
    [429, /wait/i],
    [503, /temporarily/i],
    [422, /couldn't finish/i]
  ])('HTTP %i', async (status, said) => {
    h.fetch.mockResolvedValue(new Response('{}', { status }))
    expect(await callJev({ state: {}, questions: {} }, 1000)).toBeNull()
    const failure = takeDecideFailure()
    expect(failure).toMatch(said)
    expect(failure).not.toContain(String(status))
    expect(takeDecideFailure()).toBe('')
  })

  it('sends the trimmed request, not the original', async () => {
    h.fetch.mockResolvedValue(new Response('{"answers":{}}', { status: 200 }))
    await callJev({ state: { payload: 'a'.repeat(90_000) }, questions: { q: { type: 'noul' } } }, 1000)
    expect(Buffer.byteLength(h.fetch.mock.calls[0][1].body)).toBeLessThanOrEqual(WORKER_MAX_BYTES)
  })
})
