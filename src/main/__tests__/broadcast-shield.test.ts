import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./broadcast-shield-harness')).electronMock)
vi.mock('child_process', async () => (await import('./broadcast-shield-harness')).childProcessMock)
vi.mock('../platform', async () => (await import('./broadcast-shield-harness')).platformMock)
vi.mock('../capture/ocr', () => ({ ocrRects: vi.fn() }))
vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs')
  return { ...actual, existsSync: (p: string) => p === '/fake/mm-shield' }
})

import {
  CHROME,
  boxesOn,
  frame,
  menuItem,
  openPillMenu,
  resetWorld,
  row,
  world
} from './broadcast-shield-harness'

type Shield = typeof import('../broadcast-shield')
let shield: Shield

const SECRET = row('signed in as dana@customer.example', 400)
const BAR_Y = 60
const URL_POLL_MS = 2_500

async function start(displays = 1): Promise<void> {
  vi.resetModules()
  resetWorld(displays)
  shield = await import('../broadcast-shield')
  shield.syncBroadcastShield(true, true)
}

function browse(url: string): void {
  world.frontBundle = CHROME
  world.url = url
  vi.advanceTimersByTime(URL_POLL_MS)
}

const realPlatform = process.platform

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(process, 'platform', { value: 'darwin' })
})

afterEach(() => {
  shield.stopBroadcastShield()
  vi.useRealTimers()
  Object.defineProperty(process, 'platform', { value: realPlatform })
})

describe('Sensitive sites only', () => {
  beforeEach(() => start())

  it('covers the secret, not the words before it, on a protected site', () => {
    frame(1, [row('mail.google.com/mail/u/0', BAR_Y), SECRET])
    const boxes = boxesOn(1)
    expect(boxes).toHaveLength(1)
    const secretLeft = 100 + 'signed in as '.length * 8
    const secretRight = 100 + SECRET.text.length * 8
    expect(boxes[0].x).toBeLessThanOrEqual(secretLeft)
    expect(boxes[0].x).toBeGreaterThan(100)
    expect(boxes[0].x + boxes[0].w).toBeGreaterThanOrEqual(secretRight)
    expect(boxes[0].y).toBeLessThanOrEqual(400)
    expect(boxes[0].y + boxes[0].h).toBeGreaterThanOrEqual(414)
  })

  it('protects by the browser address when the address bar was not readable', () => {
    browse('https://dashboard.stripe.com/customers')
    frame(1, [SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('leaves an unlisted site alone', () => {
    browse('https://news.example.org/')
    frame(1, [row('news.example.org', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('ignores a protected name that shows up in page text below the address bar', () => {
    browse('https://news.example.org/')
    frame(1, [row('read about dashboard.stripe.com', 300), SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('X messages are covered even though the rest of X is on Never blur', () => {
    frame(1, [row('https://x.com/messages/123', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
    frame(1, [row('https://x.com/home', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('covers a sensitive app that has no address, and leaves other apps alone', () => {
    world.frontBundle = 'com.tinyspeck.slackmacgap'
    frame(1, [SECRET])
    expect(boxesOn(1)).toHaveLength(1)
    world.frontBundle = 'com.apple.Maps'
    frame(1, [SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('a custom protected list splits on commas and new lines and ignores letter case', () => {
    shield.setBroadcastProtectedSites(' Intranet.Acme.com ,\n\n HR.acme.com \npay.acme.com')
    for (const host of ['intranet.acme.com', 'HR.ACME.COM', 'pay.acme.com']) {
      frame(1, [row('blank page', BAR_Y)])
      expect(boxesOn(1)).toEqual([])
      frame(1, [row(`${host}/people`, BAR_Y), SECRET])
      expect(boxesOn(1), host).toHaveLength(1)
    }
  })
})

describe('Everywhere', () => {
  it('covers unlisted sites and skips a Never blur site', async () => {
    await start()
    shield.setBroadcastScope('everywhere')
    browse('https://news.example.org/')
    frame(1, [row('news.example.org', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
    browse('https://www.youtube.com/watch?v=1')
    frame(1, [SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('a Never blur site in the browser does not switch off a second screen', async () => {
    await start(2)
    shield.setBroadcastScope('everywhere')
    browse('https://www.youtube.com/watch?v=1')
    frame(1, [row('youtube.com/watch', BAR_Y), SECRET])
    frame(2, [SECRET])
    expect(boxesOn(1)).toEqual([])
    expect(boxesOn(2)).toHaveLength(1)
  })

  it('a Never blur word is left readable but the secret next to it is still covered', async () => {
    await start()
    shield.setBroadcastScope('everywhere')
    shield.setBroadcastWhitelist('acmeband')
    frame(1, [row('hello@acmeband.example', 300)])
    expect(boxesOn(1)).toEqual([])
    frame(1, [row('hello@acmeband.example', 300), SECRET])
    expect(boxesOn(1).map((b) => b.y)).toEqual([396])
  })
})

describe('per-screen settings', () => {
  beforeEach(() => start(2))

  it('turning one screen off uncovers only that screen, at once', () => {
    shield.setBroadcastScope('everywhere')
    frame(1, [SECRET])
    frame(2, [SECRET])
    shield.setBroadcastScreenConfigs({
      '1': { scope: 'off', blurStyle: 'auto' },
      '2': { scope: 'everywhere', blurStyle: 'auto' }
    })
    shield.setBroadcastScreenMode('per-screen')
    expect(boxesOn(1)).toEqual([])
    expect(boxesOn(2)).toHaveLength(1)
    frame(1, [row('mail.google.com', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('switching to per-screen starts every screen from the shared settings', () => {
    shield.setBroadcastScope('everywhere')
    shield.setBroadcastBlurStyle('strong')
    shield.setBroadcastScreenMode('per-screen')
    expect(shield.getBroadcastScreensInfo()).toMatchObject([
      { id: 1, primary: true, scope: 'everywhere', blurStyle: 'strong' },
      { id: 2, primary: false, scope: 'everywhere', blurStyle: 'strong' }
    ])
  })

  it('a screen plugged in later uses the shared setting, not "off"', () => {
    shield.setBroadcastScope('everywhere')
    shield.setBroadcastScreenConfigs({ '1': { scope: 'off', blurStyle: 'auto' } })
    shield.setBroadcastScreenMode('per-screen')
    shield.setBroadcastScreenConfigs({ '1': { scope: 'off', blurStyle: 'auto' } })
    frame(2, [SECRET])
    expect(boxesOn(2)).toHaveLength(1)
  })

  it('going back to shared settings covers a screen that had been turned off', () => {
    shield.setBroadcastScope('everywhere')
    shield.setBroadcastScreenConfigs({ '1': { scope: 'off', blurStyle: 'auto' } })
    shield.setBroadcastScreenMode('per-screen')
    shield.setBroadcastScreenMode('shared')
    frame(1, [SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('the screen menu changes the screen it was opened on', () => {
    const actions: unknown[] = []
    shield.setBroadcastPillHandler((action, payload) => actions.push([action, payload]))
    shield.setBroadcastScreenMode('per-screen')
    menuItem(2, 'Off on this screen').click?.()
    expect(actions).toEqual([['screen-scope', { displayId: 2, scope: 'off' }]])
  })
})

describe('turning it off', () => {
  it('removes every overlay and ignores a frame still in flight', async () => {
    await start(2)
    shield.setBroadcastScope('everywhere')
    const daemon = world.daemon
    shield.syncBroadcastShield(false, true)
    expect(world.windows).toHaveLength(4)
    expect(world.windows.every((w) => w.destroyed)).toBe(true)
    daemon?.stdout.emit('data', Buffer.from(`${JSON.stringify({ displayId: 1, ms: 1, rects: [SECRET] })}\n`))
    expect(world.windows).toHaveLength(4)
  })

  it('the menu offers to protect an unlisted site and to stop protecting a listed one', async () => {
    await start()
    browse('https://app.example.org/settings')
    expect(openPillMenu(1).map((i) => i.label)).toContain('+ Protect app.example.org')
    shield.setBroadcastProtectedSites('app.example.org')
    expect(openPillMenu(1).map((i) => i.label)).toContain('✓ Protecting app.example.org (click to skip)')
  })

  it('sends lightweight geometry-only boxes without base64 img payloads', async () => {
    await start()
    frame(1, [row('mail.google.com/mail/u/0', BAR_Y), SECRET])
    const boxes = boxesOn(1) as Array<Record<string, unknown>>
    expect(boxes).toHaveLength(1)
    expect(boxes[0].img).toBeUndefined()
  })

  it('pushes off/bar/full scan modes to the native daemon over stdin', async () => {
    await start(2)
    const writes = (): Record<string, string>[] => {
      const mock = (world.daemon as unknown as { stdin: { write: ReturnType<typeof vi.fn> } }).stdin.write
      return mock.mock.calls.map(([line]: [string]) => JSON.parse(line.trim()).modes)
    }
    shield.setBroadcastScreenConfigs({
      '1': { scope: 'off', blurStyle: 'auto' },
      '2': { scope: 'sensitive', blurStyle: 'auto' }
    })
    shield.setBroadcastScreenMode('per-screen')
    browse('https://news.example.org/')
    frame(2, [row('news.example.org', BAR_Y), SECRET])
    expect(writes().at(-1)).toEqual({ '1': 'off', '2': 'bar' })
    browse('https://dashboard.stripe.com/customers')
    expect(writes().at(-1)).toEqual({ '1': 'off', '2': 'full' })
  })
})
