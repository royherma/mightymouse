import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { cmd: string; args: string[] }

const h = vi.hoisted(() => {
  const state = {
    calls: [] as Call[],
    reply: ((): string | Error => '') as (c: Call) => string | Error,
    computerUse: [] as Array<{ goal: string; bundleId: string; recentApps: string[] }>,
    capturedDisplays: [] as Array<unknown>,
    displays: [
      { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 0, width: 1512, height: 860 }, size: { width: 1512, height: 982 } },
      { id: 2, bounds: { x: 1512, y: 0, width: 2560, height: 1440 }, workArea: { x: 1512, y: 0, width: 2560, height: 1400 }, size: { width: 2560, height: 1440 } }
    ]
  }
  const execFile = Object.assign(() => {}, {
    [Symbol.for('nodejs.util.promisify.custom')]: async (cmd: string, args: string[]) => {
      const call = { cmd, args }
      state.calls.push(call)
      const out = state.reply(call)
      if (out instanceof Error) throw out
      return { stdout: `${out}\n`, stderr: '' }
    }
  })
  return { state, execFile }
})

vi.mock('node:child_process', () => ({ execFile: h.execFile }))
vi.mock('electron', () => ({
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
  screen: {
    getPrimaryDisplay: () => h.state.displays[0],
    getAllDisplays: () => h.state.displays,
    getDisplayNearestPoint: (p: { x: number; y: number }) =>
      h.state.displays.find((d) => p.x >= d.bounds.x && p.x < d.bounds.x + d.bounds.width) ?? h.state.displays[0]
  }
}))
vi.mock('../../../platform', () => ({
  captureScreenshot: async (target?: unknown) => {
    h.state.capturedDisplays.push(target)
    return null
  }
}))
vi.mock('../../../actions/computer-use/observe', () => ({
  observeScreen: async () => ({
    appName: 'Google Chrome',
    windowTitle: 'Acme · Collective',
    urlHost: 'admin.shopify.com',
    pressables: [],
    fields: []
  }),
  describeItem: () => ''
}))
vi.mock('../../../actions/computer-use/agent-cursor', () => ({ flashAgentCursor: () => 0 }))
vi.mock('../../../actions/computer-use/loop', () => ({
  runComputerUse: async (o: { goal: string; bundleId: string; recentApps: string[] }) => {
    h.state.computerUse.push({ goal: o.goal, bundleId: o.bundleId, recentApps: o.recentApps })
    return { ok: true, line: 'Done in Brave.' }
  }
}))

const { SCREEN_HANDLERS } = await import('../screen-tools')

type Result = { content: Array<{ type: string; text?: string }>; isError?: boolean }
const run = (tool: string, args: Record<string, unknown>): Promise<Result> =>
  (SCREEN_HANDLERS[tool].run as unknown as (a: Record<string, unknown>) => Promise<Result>)(args)
const text = (r: Result): string => r.content[0]?.text ?? ''
const scriptOf = (c: Call): string => c.args[c.args.indexOf('-e') + 1]
const appOf = (c: Call): string | undefined => /tell application "([^"]+)"/.exec(scriptOf(c))?.[1]
const osa = (): Call[] => h.state.calls.filter((c) => c.cmd === 'osascript')

const realPlatform = process.platform
beforeAll(() => Object.defineProperty(process, 'platform', { value: 'darwin' }))
afterAll(() => Object.defineProperty(process, 'platform', { value: realPlatform }))
beforeEach(() => {
  h.state.calls = []
  h.state.computerUse = []
  h.state.capturedDisplays = []
  h.state.displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 0, width: 1512, height: 860 }, size: { width: 1512, height: 982 } },
    { id: 2, bounds: { x: 1512, y: 0, width: 2560, height: 1440 }, workArea: { x: 1512, y: 0, width: 2560, height: 1400 }, size: { width: 2560, height: 1440 } }
  ]
  h.state.reply = () => ''
})

describe('desktop_browser_tabs', () => {
  it('scans every scriptable browser, lists Firefox as running-only, and joins tabs from several windows', async () => {
    h.state.reply = (c) => {
      const script = scriptOf(c)
      if (script.includes('Firefox') && script.includes('is running')) return 'true'
      if (appOf(c) === 'Google Chrome')
        return 'Google Chrome 1:1 | Docs | https://docs.example\nGoogle Chrome 2:1 | Mail | https://mail.example'
      if (appOf(c) === 'Safari') return 'Safari 1:1 | News | https://news.example'
      return ''
    }
    const r = await run('desktop_browser_tabs', {})
    expect(r.isError).toBe(false)
    expect(osa().map(appOf).filter(Boolean)).toEqual([
      'Google Chrome',
      'Safari',
      'Arc',
      'Brave Browser',
      'Microsoft Edge'
    ])
    expect(text(r).split('\n')).toEqual([
      'Google Chrome 1:1 | Docs | https://docs.example',
      'Google Chrome 2:1 | Mail | https://mail.example',
      'Safari 1:1 | News | https://news.example',
      'Firefox | running (use screen_do with app="Firefox")'
    ])
  })

  it('reads Safari tab titles with "name of t" and Chromium ones with "title of t"', async () => {
    await run('desktop_browser_tabs', { browser: 'safari' })
    await run('desktop_browser_tabs', { browser: 'Brave' })
    const [safari, brave] = osa()
    expect(appOf(safari)).toBe('Safari')
    expect(scriptOf(safari)).toContain('(name of t)')
    expect(appOf(brave)).toBe('Brave Browser')
    expect(scriptOf(brave)).toContain('(title of t)')
  })

  it('one browser failing (not installed, no permission) does not hide the others', async () => {
    h.state.reply = (c) =>
      appOf(c) === 'Google Chrome'
        ? new Error('-1743 not authorized')
        : appOf(c) === 'Arc'
          ? 'Arc 1:1 | Board | https://b.example'
          : ''
    const r = await run('desktop_browser_tabs', {})
    expect(text(r)).toBe('Arc 1:1 | Board | https://b.example')
  })

  it('nothing open says so without an error, an unknown browser is an error', async () => {
    expect(await run('desktop_browser_tabs', {})).toMatchObject({
      isError: false,
      content: [{ text: 'No supported desktop browser tabs are open right now.' }]
    })
    h.state.calls = []
    const r = await run('desktop_browser_tabs', { browser: 'netscape' })
    expect(r).toMatchObject({ isError: true, content: [{ text: 'Unknown browser "netscape".' }] })
    expect(h.state.calls).toHaveLength(0)
  })
})

describe('desktop_browser_focus', () => {
  it('hands the target to osascript as an argument, never pasted into the script', async () => {
    const target = '" & (do shell script "touch /tmp/pwned") & "'
    await run('desktop_browser_focus', { target, browser: 'chrome' })
    const [c] = osa()
    expect(c.args).toContain(target)
    expect(scriptOf(c)).not.toContain('pwned')
    expect(scriptOf(c)).toContain('set needle to item 1 of argv')
  })

  it('stops at the first browser that has the tab and raises that window', async () => {
    h.state.reply = (c) =>
      appOf(c) === 'Safari' ? 'FOCUSED | Safari | Inbox | https://mail.example' : 'NOT_FOUND'
    const r = await run('desktop_browser_focus', { target: 'mail.example' })
    expect(text(r)).toBe('FOCUSED | Safari | Inbox | https://mail.example')
    expect(osa().map(appOf)).toEqual(['Google Chrome', 'Safari'])
    expect(scriptOf(osa()[1])).toContain('set current tab of w to t')
    expect(scriptOf(osa()[1])).toContain('perform action "AXRaise"')
    expect(scriptOf(osa()[0])).toContain('set active tab index of w to tIdx')
  })

  it('a URL goes to that exact page: exact tab first, else the same site tab is reused and sent there', async () => {
    h.state.reply = (c) =>
      c.args.includes('host')
        ? 'FOCUSED | Google Chrome | https://clarity.microsoft.com/projects | https://clarity.microsoft.com/x'
        : 'NOT_FOUND'
    const r = await run('desktop_browser_focus', {
      target: 'https://clarity.microsoft.com/projects',
      browser: 'chrome'
    })
    const modes = osa().map((c) => c.args.find((a: string) => a === 'exact' || a === 'host'))
    expect(modes).toEqual(['exact', 'host'])
    expect(text(r)).toMatch(/went to the page/)
    expect(scriptOf(osa()[1])).toContain('set URL of t to pageUrl')
    expect(h.state.calls.filter((c) => c.cmd === 'open')).toEqual([])
  })

  it('an unmatched URL opens in the browser that was asked for', async () => {
    h.state.reply = () => 'NOT_FOUND'
    const r = await run('desktop_browser_focus', {
      target: 'https://example.com/a',
      browser: 'firefox'
    })
    expect(osa()).toHaveLength(0)
    expect(h.state.calls).toEqual([
      { cmd: 'open', args: ['-a', 'Firefox', 'https://example.com/a'] }
    ])
    expect(text(r)).toBe('OPENED | Firefox | https://example.com/a')
  })

  it('falls back to the default browser when the named one cannot open the URL', async () => {
    h.state.reply = (c) =>
      c.cmd === 'open' && c.args[0] === '-a'
        ? new Error('Unable to find application named Arc')
        : 'NOT_FOUND'
    await run('desktop_browser_focus', { target: 'https://example.com', browser: 'arc' })
    expect(h.state.calls.filter((c) => c.cmd === 'open')).toEqual([
      { cmd: 'open', args: ['-a', 'Arc', 'https://example.com'] },
      { cmd: 'open', args: ['https://example.com'] }
    ])
  })

  it('an unmatched plain word is an error and opens nothing', async () => {
    h.state.reply = () => 'NOT_FOUND'
    const r = await run('desktop_browser_focus', { target: 'quarterly report' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('No open browser tab matches "quarterly report".')
    expect(h.state.calls.some((c) => c.cmd === 'open')).toBe(false)
  })
})

describe('screen_do', () => {
  it('a browser nickname brings the real app forward and hands its bundle id to Computer Use', async () => {
    const r = await run('screen_do', { goal: 'open the pricing tab', app: 'brave' })
    const [activate] = osa()
    expect(activate.args.at(-1)).toBe('Brave Browser')
    expect(scriptOf(activate)).not.toContain('Brave')
    expect(h.state.computerUse).toEqual([
      { goal: 'open the pricing tab', bundleId: 'com.brave.Browser', recentApps: ['brave'] }
    ])
    expect(r).toMatchObject({ isError: false, content: [{ text: 'Done in Brave.' }] })
  })

  it('a non-browser app is activated by its own name with no bundle id', async () => {
    await run('screen_do', { goal: 'new note', app: 'Notes' })
    expect(osa()[0].args.at(-1)).toBe('Notes')
    expect(h.state.computerUse[0].bundleId).toBe('')
  })
})

describe('screen_read multi-display', () => {
  it('auto-detects the external monitor and passes exact display bounds when the front window sits on display 2', async () => {
    h.state.reply = (c) => (scriptOf(c).includes('position of front window') ? '1600,100,1400,900' : '')
    const r = await run('screen_read', {})
    expect(r.isError).toBe(false)
    expect(h.state.capturedDisplays).toEqual([
      { displayIndex: 2, bounds: { x: 1512, y: 0, width: 2560, height: 1440 } }
    ])
    expect(text(r)).toContain('Display: 2 of 2 (1:1512x982(primary), 2:2560x1440)')
  })

  it('respects an explicit display number without querying window position', async () => {
    const r = await run('screen_read', { display: 2 })
    expect(r.isError).toBe(false)
    expect(h.state.capturedDisplays).toEqual([
      { displayIndex: 2, bounds: { x: 1512, y: 0, width: 2560, height: 1440 } }
    ])
    expect(osa()).toHaveLength(0)
    expect(text(r)).toContain('Display: 2 of 2')
  })

  it('handles 5 monitors including negative-coordinate left and portrait displays', async () => {
    h.state.displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1117 }, workArea: { x: 0, y: 0, width: 1728, height: 1080 }, size: { width: 1728, height: 1117 } },
      { id: 2, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, workArea: { x: -1920, y: 0, width: 1920, height: 1050 }, size: { width: 1920, height: 1080 } },
      { id: 3, bounds: { x: 1728, y: 0, width: 2560, height: 1440 }, workArea: { x: 1728, y: 0, width: 2560, height: 1400 }, size: { width: 2560, height: 1440 } },
      { id: 4, bounds: { x: 4288, y: -200, width: 1080, height: 1920 }, workArea: { x: 4288, y: -200, width: 1080, height: 1880 }, size: { width: 1080, height: 1920 } },
      { id: 5, bounds: { x: 0, y: -1440, width: 2560, height: 1440 }, workArea: { x: 0, y: -1440, width: 2560, height: 1400 }, size: { width: 2560, height: 1440 } }
    ]
    h.state.reply = (c) => (scriptOf(c).includes('position of front window') ? '-1800,50,1400,900' : '')
    const r = await run('screen_read', {})
    expect(r.isError).toBe(false)
    expect(h.state.capturedDisplays).toEqual([
      { displayIndex: 2, bounds: { x: -1920, y: 0, width: 1920, height: 1080 } }
    ])
    expect(text(r)).toContain('Display: 2 of 5')
  })

  it('returns a clear error listing connected displays when requested display is out of range', async () => {
    const r = await run('screen_read', { display: 5 })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('Display 5 not found. Connected displays: 1:1512x982(primary), 2:2560x1440.')
    expect(h.state.capturedDisplays).toEqual([])
  })
})
