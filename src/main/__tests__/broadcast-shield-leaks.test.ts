import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transformSync } from 'esbuild'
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
  resetWorld,
  row,
  unchangedFrame,
  world
} from './broadcast-shield-harness'

type Shield = typeof import('../broadcast-shield')
let shield: Shield

const SECRET = row('signed in as dana@customer.example', 400)
const TAB_Y = 12
const BAR_Y = 60

async function start(displays = 1): Promise<void> {
  vi.resetModules()
  resetWorld(displays)
  shield = await import('../broadcast-shield')
  shield.syncBroadcastShield(true, true)
}

function browse(url: string): void {
  world.frontBundle = CHROME
  world.url = url
  vi.advanceTimersByTime(2_500)
}

/** The real handler out of index.ts, which cannot be imported: it boots the whole app. */
async function wireRealPillHandler(over: Record<string, string>): Promise<Record<string, string>> {
  const { PREFS } = await import('../store/prefs')
  const store: Record<string, string> = {
    BroadcastScope: 'sensitive',
    BroadcastProtectedSites: PREFS.getBroadcastProtectedSites(),
    BroadcastWhitelist: PREFS.getBroadcastWhitelist(),
    ...over
  }
  const prefs = new Proxy({}, {
    get: (_, name: string) =>
      name.startsWith('get') ? () => store[name.slice(3)] : (v: string) => void (store[name.slice(3)] = v)
  })
  const src = readFileSync(resolve(__dirname, '../index.ts'), 'utf-8')
  const open = 'setBroadcastPillHandler('
  const from = src.indexOf(`${open}(action, payload) =>`) + open.length
  const to = src.indexOf('\n    })\n', from) + '\n    }'.length
  const js = transformSync(`return (${src.slice(from, to)})`.replace('return ', 'export default '), { loader: 'ts' }).code
  const body = js.replace('export default ', 'return ')
  const deps: Record<string, unknown> = { ...shield, PREFS: prefs }
  shield.setBroadcastPillHandler(new Function(...Object.keys(deps), body)(...Object.values(deps)))
  return store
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

describe('Never blur matches pages it does not name', () => {
  beforeEach(() => start())

  it('x.com on Never blur does not uncover dropbox.com', () => {
    shield.setBroadcastScope('everywhere')
    browse('https://www.dropbox.com/home')
    frame(1, [row('dropbox.com/home', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('a protected site stays covered when a Never blur name is in its path', () => {
    const url = 'vercel.com/acme/caption-lab/settings/environment-variables'
    browse(`https://${url}`)
    frame(1, [row(url, BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('a protected site stays covered when a background tab is named after a Never blur site', () => {
    browse('https://dashboard.stripe.com/customers')
    frame(1, [row('caption-lab', TAB_Y), row('dashboard.stripe.com/customers', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('a terminal stays covered when its folder is named after a Never blur site', () => {
    world.frontBundle = 'com.apple.Terminal'
    frame(1, [row('caption-lab -- -zsh -- 120x40', TAB_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })
})

describe('a Never blur name that is not the page itself', () => {
  beforeEach(async () => {
    await start()
    shield.setBroadcastScope('everywhere')
  })

  it.each(['bank.example.org/login?next=x.com', 'x.com.evil.example', 'notyoutube.com/a'])('%s stays covered', (url) => {
    browse(`https://${url}`)
    frame(1, [row(url, BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('a tab named after a Never blur site does not uncover the page in front', () => {
    browse('https://bank.example.org/')
    frame(1, [row('youtube.com', TAB_Y), row('bank.example.org', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('a background tab titled after a protected site does not blur a Never blur page', () => {
    shield.setBroadcastScope('sensitive')
    browse('https://x.com/home')
    frame(1, [row('Nimbus Outreach · Control Room', TAB_Y), row('x.com/home', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
  })

  it('a command or an email naming x.com does not uncover a terminal', () => {
    world.frontBundle = 'com.apple.Terminal'
    frame(1, [row('curl https://x.com/home', TAB_Y), row('me@x.com', BAR_Y), SECRET])
    expect(boxesOn(1).map((b) => b.y)).toEqual([BAR_Y - 4, 396])
  })

  it('subdomains and the bare local name of a Never blur entry are still skipped', () => {
    for (const url of ['m.youtube.com/watch', 'caption-lab.localhost:4000/edit']) {
      browse(`https://${url}`)
      frame(1, [row(url, BAR_Y), SECRET])
      expect(boxesOn(1), url).toEqual([])
    }
  })
})

describe('the screen changes nothing, so the blur is never put back', () => {
  it('a second screen showing Gmail stays covered when the browser on the first changes page', async () => {
    await start(2)
    browse('https://one.example.org/')
    frame(2, [row('mail.google.com/mail/u/0', BAR_Y), SECRET])
    expect(boxesOn(2)).toHaveLength(1)
    browse('https://two.example.org/')
    unchangedFrame(2)
    expect(boxesOn(2)).toHaveLength(1)
  })

  it('choosing Everywhere covers a page that is sitting still', async () => {
    await start()
    browse('https://one.example.org/')
    frame(1, [row('one.example.org', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
    shield.setBroadcastScope('everywhere')
    unchangedFrame(1)
    expect(boxesOn(1)).toHaveLength(1)
  })
})

describe('a still page after a setting changes', () => {
  it('turning "Show blur on my screen" back on covers it', async () => {
    await start()
    shield.setBroadcastScope('everywhere')
    frame(1, [SECRET])
    shield.syncBroadcastShield(true, false, true)
    expect(boxesOn(1)).toEqual([])
    shield.syncBroadcastShield(true, true, true)
    unchangedFrame(1)
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('leaving Slack on a second screen for another app does not uncover it', async () => {
    await start(2)
    world.frontBundle = 'com.tinyspeck.slackmacgap'
    vi.advanceTimersByTime(2_500)
    frame(2, [SECRET])
    expect(boxesOn(2)).toHaveLength(1)
    world.frontBundle = 'com.apple.Maps'
    vi.advanceTimersByTime(2_500)
    unchangedFrame(2)
    expect(boxesOn(2)).toHaveLength(1)
  })

  it('moving to an unlisted page clears the old blur once the address is known', async () => {
    await start()
    browse('https://mail.google.com/')
    frame(1, [row('news.example.org', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
    browse('https://news.example.org/')
    unchangedFrame(1)
    expect(boxesOn(1)).toEqual([])
  })
})

describe('the pill menu', () => {
  it('control: "+ Protect" covers a site that is on neither list', async () => {
    await start()
    await wireRealPillHandler({})
    browse('https://bank.example.org/')
    menuItem(1, '+ Protect bank.example.org').click?.()
    frame(1, [row('bank.example.org', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('"+ Protect youtube.com" protects it although it ships on Never blur', async () => {
    await start()
    await wireRealPillHandler({})
    browse('https://www.youtube.com/account')
    menuItem(1, '+ Protect youtube.com').click?.()
    frame(1, [row('youtube.com/account', BAR_Y), SECRET])
    expect(boxesOn(1)).toHaveLength(1)
  })

  it('"+ Protect" on a Sensitive-only screen never adds the site to Never blur', async () => {
    await start(2)
    shield.setBroadcastScope('everywhere')
    shield.setBroadcastScreenConfigs({
      '1': { scope: 'sensitive', blurStyle: 'auto' },
      '2': { scope: 'everywhere', blurStyle: 'auto' }
    })
    shield.setBroadcastScreenMode('per-screen')
    const store = await wireRealPillHandler({ BroadcastScope: 'everywhere' })
    browse('https://bank.example.org/')
    menuItem(1, '+ Protect bank.example.org').click?.()
    expect(store.BroadcastWhitelist).not.toContain('bank.example.org')
    expect(store.BroadcastProtectedSites).toContain('bank.example.org')
  })

  it('"click to skip" works on a site protected by a partial name or a path', async () => {
    await start()
    const store = await wireRealPillHandler({ BroadcastProtectedSites: '-admin, x.com/messages', BroadcastWhitelist: '' })
    shield.setBroadcastProtectedSites(store.BroadcastProtectedSites)
    shield.setBroadcastWhitelist('')
    for (const url of ['acme-admin.example.org/users', 'x.com/messages/1']) {
      browse(`https://${url}`)
      menuItem(1, 'click to skip').click?.()
      frame(1, [row(url, BAR_Y), SECRET])
      expect(boxesOn(1), url).toEqual([])
    }
    expect(store.BroadcastProtectedSites).toBe('-admin')
  })

  it('"Skip localhost" stops covering localhost', async () => {
    await start()
    shield.setBroadcastScope('everywhere')
    await wireRealPillHandler({ BroadcastScope: 'everywhere' })
    browse('http://localhost:3000/')
    menuItem(1, 'Skip localhost').click?.()
    frame(1, [row('localhost:3000', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
  })
})

describe('the shipped Never blur list', () => {
  it('skips yapcut, which is on it', async () => {
    await start()
    const { PREFS } = await import('../store/prefs')
    shield.setBroadcastWhitelist(PREFS.getBroadcastWhitelist())
    shield.setBroadcastScope('everywhere')
    browse('http://yapcut.localhost:3000/')
    frame(1, [row('yapcut.localhost:3000', BAR_Y), SECRET])
    expect(boxesOn(1)).toEqual([])
  })
})
