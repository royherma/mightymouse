import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, net: { fetch: h.fetch } }))

const { inlineIcon } = await import('../side-browser-history')

describe('IPv4-mapped IPv6 favicons are local network too', () => {
  it.each(['http://[::ffff:192.168.1.1]/favicon.ico', 'http://[::ffff:127.0.0.1]:8080/favicon.ico', 'http://[::]/favicon.ico'])('%s is never fetched', async (favicon) => {
    h.fetch.mockReset().mockResolvedValue(new Response(new Uint8Array(4), { headers: { 'content-type': 'image/png' } }))
    await inlineIcon(`https://${Math.random().toString(36).slice(2)}.example/`, favicon)
    expect(h.fetch.mock.calls.map((c) => new URL(c[0] as string).hostname)).toEqual(['www.google.com'])
  })
})
