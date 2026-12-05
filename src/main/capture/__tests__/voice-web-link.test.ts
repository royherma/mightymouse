import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ askProxy: vi.fn() }))
vi.mock('../../fast-rewrite', () => ({ askProxy: h.askProxy }))
vi.mock('../../actions/decide-transport', () => ({ callJev: vi.fn() }))

import { prefetchLink } from '../voice-web-step'

const replies = (text: string) => h.askProxy.mockResolvedValueOnce({ ok: true, text })

beforeEach(() => h.askProxy.mockReset())

describe('prefetchLink turns the model reply into a safe link', () => {
  it('skips the model call when nothing in the sentence sounds like the web', () => {
    expect(prefetchLink('open Slack and turn the volume up')).toBeNull()
    expect(h.askProxy).not.toHaveBeenCalled()
  })

  it('"play some jazz on YouTube" -> the results page, and always presses the first result', async () => {
    replies('Sure: {"url":"https://www.youtube.com/results?search_query=jazz","press":""}')
    const link = await prefetchLink('play some jazz on YouTube')
    expect(link?.url.href).toBe('https://www.youtube.com/results?search_query=jazz')
    expect(link?.press).toBe('the first result to play')
  })

  it('keeps the model press when they did not ask to play or watch', async () => {
    replies('{"url":"https://www.google.com/search?q=weather","press":"  "}')
    expect((await prefetchLink('search Google for the weather'))?.press).toBe('')
  })

  it.each([
    ['javascript url', '{"url":"javascript:alert(1)","press":""}'],
    ['file url', '{"url":"file:///etc/passwd","press":""}'],
    ['not a url', '{"url":"jazz videos","press":""}'],
    ['no json', 'I would open YouTube for you'],
    ['broken json', '{"url": "https://youtube.com", '],
  ])('rejects a %s', async (_why, text) => {
    replies(text)
    expect(await prefetchLink('look up jazz online')).toBeNull()
  })

  it('a failed model call is no link, not a throw', async () => {
    h.askProxy.mockResolvedValueOnce({ ok: false, reason: 'timeout', message: 'slow' })
    expect(await prefetchLink('search youtube for cats')).toBeNull()
  })
})
