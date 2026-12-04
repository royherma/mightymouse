import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/nonexistent', getAppPath: () => '/nonexistent' },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  net: { fetch: vi.fn() },
  session: {},
  screen: {},
  shell: {},
  clipboard: {},
  Menu: {},
  BrowserWindow: {},
  WebContentsView: class {}
}))

const { normalizeAddress } = await import('../side-browser')

const search = (q: string): string => `https://www.google.com/search?q=${encodeURIComponent(q)}`

describe('normalizeAddress', () => {
  it('opens a *.localhost name over http, with or without a port and path', () => {
    expect(normalizeAddress('mm-tools.localhost:4810')).toBe('http://mm-tools.localhost:4810')
    expect(normalizeAddress('yapcut-preview.localhost:4901/?v=intro')).toBe('http://yapcut-preview.localhost:4901/?v=intro')
    expect(normalizeAddress('a.b.localhost')).toBe('http://a.b.localhost')
  })

  it('still opens bare localhost, an IPv4 address and [::1] over http', () => {
    expect(normalizeAddress('localhost:3000')).toBe('http://localhost:3000')
    expect(normalizeAddress('127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080/x')
    expect(normalizeAddress('[::1]:5173')).toBe('http://[::1]:5173')
  })

  it('does not treat a public domain that merely contains "localhost" as local', () => {
    expect(normalizeAddress('localhost.example.com')).toBe('https://localhost.example.com')
    expect(normalizeAddress('mylocalhost.com')).toBe('https://mylocalhost.com')
  })

  it('sends a typed domain over https and leaves an explicit scheme alone', () => {
    expect(normalizeAddress('example.com/docs')).toBe('https://example.com/docs')
    expect(normalizeAddress('http://example.com')).toBe('http://example.com')
    expect(normalizeAddress('  ')).toBe('about:blank')
  })

  it('searches anything that is not an address', () => {
    expect(normalizeAddress('what is localhost')).toBe(search('what is localhost'))
    expect(normalizeAddress('localhostify')).toBe(search('localhostify'))
  })
})
