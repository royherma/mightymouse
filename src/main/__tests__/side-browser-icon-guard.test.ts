import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, net: { fetch: h.fetch } }))

const { inlineIcon } = await import('../side-browser-history')

const png = (bytes: number, type = 'image/png', length: number | null = bytes) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': type, ...(length === null ? {} : { 'content-length': String(length) }) } })

let n = 0
const unique = (host: string) => `${host.replace('{n}', String(++n))}`

beforeEach(() => h.fetch.mockReset())

describe('favicons are never fetched from the local network', () => {
  it.each([
    'http://192.168.1.1/favicon.ico',
    'http://10.0.0.5/icon.png',
    'http://172.20.0.1/icon.png',
    'http://127.0.0.1:8080/favicon.ico',
    'http://169.254.169.254/latest/meta-data',
    'http://localhost:3000/favicon.ico',
    'http://router.local/favicon.ico',
    'http://[::1]/favicon.ico',
    'file:///etc/passwd'
  ])('%s', async (favicon) => {
    expect(await inlineIcon(`https://public-${++n}.example/`, favicon)).toBeUndefined()
    expect(h.fetch.mock.calls.map((c) => c[0])).not.toContain(favicon)
  })

  it('a LAN page with no favicon does not send its host to the public favicon service', async () => {
    expect(await inlineIcon(unique('http://192.168.7.{n}/admin'))).toBeUndefined()
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it('172.32.x is public, not private', async () => {
    h.fetch.mockResolvedValueOnce(png(10))
    expect(await inlineIcon(unique('https://site{n}.example/'), unique('http://172.32.0.{n}/i.png'))).toMatch(/^data:image\/png;base64,/)
  })
})

describe('favicon response checks', () => {
  it('a public favicon becomes a data url, charset stripped from the type', async () => {
    h.fetch.mockResolvedValueOnce(png(4, 'image/svg+xml; charset=utf-8'))
    expect(await inlineIcon(unique('https://a{n}.example/'), unique('https://a{n}.example/f.svg'))).toBe('data:image/svg+xml;base64,AAAAAA==')
  })

  it('an icon the server says is over 256 KB is skipped for the fallback, and a body over 256 KB is dropped', async () => {
    h.fetch.mockResolvedValueOnce(png(10, 'image/png', 300 * 1024)).mockResolvedValueOnce(png(10))
    expect(await inlineIcon(unique('https://b{n}.example/'), unique('https://b{n}.example/big.png'))).toMatch(/^data:/)
    expect(h.fetch).toHaveBeenCalledTimes(2)

    h.fetch.mockReset().mockResolvedValueOnce(png(256 * 1024 + 1, 'image/png', null)).mockResolvedValueOnce(png(256 * 1024 + 1, 'image/png', null))
    expect(await inlineIcon(unique('https://c{n}.example/'), unique('https://c{n}.example/big.png'))).toBeUndefined()
  })

  it('a non-image answer falls back to the favicon service for a public page', async () => {
    h.fetch.mockResolvedValueOnce(new Response('<html>', { headers: { 'content-type': 'text/html' } })).mockResolvedValueOnce(png(3))
    const host = unique('d{n}.example')
    expect(await inlineIcon(`https://${host}/`, `https://${host}/favicon.ico`)).toMatch(/^data:image\/png/)
    expect(h.fetch.mock.calls[1][0]).toBe(`https://www.google.com/s2/favicons?domain=${host}&sz=64`)
  })
})
