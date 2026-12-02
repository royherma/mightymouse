import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../hooks/use-mirror', () => ({ PREVIEW_MODE: false }))
vi.mock('../host-capabilities', () => ({ capabilities: { shell: 'pwa' } }))

type Listener = (e: Record<string, unknown>) => void
const PAGE = 'https://192.168.1.20:17771/'

let sent: string[] = []
const listeners = new Map<string, Listener>()

beforeEach(async () => {
  sent = []
  listeners.clear()
  vi.stubGlobal('fetch', (_url: unknown, init: { body?: string } = {}) => {
    sent.push(init.body ?? '')
    return Promise.resolve(new Response(null, { status: 204 }))
  })
  vi.stubGlobal('window', { addEventListener: (type: string, fn: Listener) => void listeners.set(type, fn) })
  vi.stubGlobal('document', { getElementById: () => null, visibilityState: 'visible', scripts: [] })
  vi.stubGlobal('location', new URL(`${PAGE}?d=abc`))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.resetModules()
  const { installClientErrorHooks } = await import('../DeckBoundary')
  installClientErrorHooks()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const fire = (e: Record<string, unknown>): void => listeners.get('error')?.({ message: 'boom', ...e })

describe('phone page error hook: scripts the browser injects', () => {
  it('drops an error at line 1 of the page itself (browser-injected script)', () => {
    fire({ filename: PAGE, lineno: 1, message: "undefined is not an object (evaluating 'window.ethereum.selectedAddress = undefined')" })
    expect(sent).toHaveLength(0)
  })

  it('drops it even when the error URL carries a different query string', () => {
    fire({ filename: `${PAGE}?d=other#x`, lineno: 1 })
    expect(sent).toHaveLength(0)
  })

  it('still reports line 1 of our minified bundle', () => {
    fire({ filename: 'https://192.168.1.20:17771/assets/deck-4f2a9c.js', lineno: 1 })
    expect(sent).toHaveLength(1)
  })

  it('still reports a page error below line 1', () => {
    fire({ filename: PAGE, lineno: 12 })
    expect(sent).toHaveLength(1)
  })

  it('still reports line 1 of the same path on another origin', () => {
    fire({ filename: 'https://evil.example/', lineno: 1 })
    expect(sent).toHaveLength(1)
  })

  it.each([
    ['no filename', { lineno: 1 }],
    ['an empty filename', { filename: '', lineno: 1 }],
    ['an unparseable filename', { filename: 'not a url', lineno: 1 }]
  ])('still reports an error with %s', (_name, e) => {
    fire(e)
    expect(sent).toHaveLength(1)
  })
})
