import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  replies: [] as Array<string | Error>,
  calls: [] as string[][]
}))

vi.mock('node:child_process', () => ({
  execFile: (
    _cmd: string,
    args: string[],
    _opts: unknown,
    cb: (e: unknown, o?: unknown) => void
  ) => {
    h.calls.push(args)
    const next = h.replies.shift() ?? '{"r":null}'
    if (next instanceof Error) cb(Object.assign(next, { stderr: next.message }))
    else cb(null, { stdout: next, stderr: '' })
  }
}))
vi.mock('../../../browser-task/page-driver', () => ({
  PAGE_SCRIPT: '/*engine*/',
  controlLine: (c: { ref: string; label: string }) => `[${c.ref}] ${c.label}`
}))
vi.mock('../../../actions/computer-use/loop', () => ({
  needsOwner: (label: string, posting: boolean) =>
    (posting ? /send|post/i : /pay|delete/i).test(label)
}))

const { CHROME_PAGE_HANDLERS, appFor, wrapExpr } = await import('../chrome-page')
const page = (controls: Array<{ ref: string; label: string }>): string =>
  JSON.stringify({ r: { url: 'https://x.test/', title: 'X', text: 'hi', controls } })
const run = (
  tool: string,
  args: Record<string, unknown>
): Promise<{ isError?: boolean; content: Array<{ text: string }> }> =>
  CHROME_PAGE_HANDLERS[tool].run(args as never, {} as never) as never

const realPlatform = process.platform
beforeAll(() => Object.defineProperty(process, 'platform', { value: 'darwin' }))
afterAll(() => Object.defineProperty(process, 'platform', { value: realPlatform }))

beforeEach(() => {
  h.replies = []
  h.calls = []
})

describe('real Chrome page tools', () => {
  it('says how to turn on JavaScript from Apple Events when Chrome refuses', async () => {
    h.replies.push(new Error('Executing JavaScript through AppleScript is turned off.'))
    const r = await run('desktop_browser_read', {})
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/View > Developer > Allow JavaScript from Apple Events/)
  })

  it('reads the active tab with numbered controls and passes the script as an argument', async () => {
    h.replies.push(page([{ ref: '1', label: 'Search' }]))
    const r = await run('desktop_browser_read', {})
    expect(r.content[0].text).toContain('Google Chrome | https://x.test/')
    expect(r.content[0].text).toContain('[1] Search')
    expect(h.calls[0][1]).toContain('tell application "Google Chrome"')
    expect(h.calls[0][2]).toContain('engine')
  })

  it('refuses pay and unasked send buttons before touching the page', async () => {
    h.replies.push(page([{ ref: '1', label: 'Pay now' }]))
    expect((await run('desktop_browser_press', { ref: '1' })).isError).toBe(true)
    h.replies.push(page([{ ref: '2', label: 'Send' }]))
    expect((await run('desktop_browser_press', { ref: '2' })).content[0].text).toMatch(/user_asked/)
    expect(h.calls).toHaveLength(2)
  })

  it('reports an Are you sure question and its answer', async () => {
    h.replies.push(
      page([{ ref: '3', label: 'Archive' }]),
      '{"r":"Sure?"}',
      page([{ ref: '3', label: 'Archive' }])
    )
    const r = await run('desktop_browser_press', { ref: '3', confirm: true })
    expect(r.content[0].text).toMatch(/asked "Sure\?" and it was answered OK/)
  })

  it('waits for async page work by polling', async () => {
    h.replies.push(
      page([{ ref: '4', label: 'Box' }]),
      '{"r":"text"}',
      '{"pending":"a"}',
      '{"pending":1}',
      '{"r":{"ok":true}}',
      '{"r":"hello"}'
    )
    const r = await run('desktop_browser_type', { ref: '4', text: 'hello' })
    expect(r.content[0].text).toBe('Typed into "Box". It now reads:\nhello')
  })

  it('knows Chrome-family browsers only', () => {
    expect(appFor('brave')).toBe('Brave Browser')
    expect(appFor('safari')).toBeNull()
    expect(wrapExpr('S', '1+1', 'id')).toContain('S;')
  })
})
