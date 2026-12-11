import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ packaged: true, staging: false, on: false, atLogin: false, up: 9999, set: vi.fn() }))

vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), uptime: () => h.up }))
vi.mock('../../shared/config', () => ({
  CONFIG: {
    get IS_STAGING() {
      return h.staging
    }
  }
}))
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return h.packaged
    },
    getLoginItemSettings: () => ({ openAtLogin: h.on, wasOpenedAtLogin: h.atLogin }),
    setLoginItemSettings: (s: { openAtLogin: boolean }) => {
      h.set(s)
      h.on = s.openAtLogin
    }
  }
}))

const load = async (): Promise<typeof import('../login-item')> => {
  vi.resetModules()
  return import('../login-item')
}

beforeEach(() => {
  Object.assign(h, { packaged: true, staging: false, on: false, atLogin: false, up: 9999 })
  h.set.mockClear()
})

describe('open at login', () => {
  it('turns on and off in the shipped app', async () => {
    const m = await load()
    expect(m.setOpenAtLogin(true)).toBe(true)
    expect(m.getOpenAtLogin()).toBe(true)
    expect(m.setOpenAtLogin(false)).toBe(false)
  })

  it.each([
    ['dev', { packaged: false }],
    ['staging', { staging: true }]
  ])('never registers a %s build', async (_, over) => {
    Object.assign(h, over)
    expect((await load()).setOpenAtLogin(true)).toBe(false)
    expect(h.set).not.toHaveBeenCalled()
  })
})

describe('quiet start', () => {
  it('is quiet once when macOS says it opened the app at login', async () => {
    Object.assign(h, { on: true, atLogin: true })
    const m = await load()
    expect(m.consumeLoginLaunch()).toBe(true)
    expect(m.consumeLoginLaunch()).toBe(false)
  })

  it('is quiet right after a restart even without the macOS flag', async () => {
    Object.assign(h, { on: true, up: 40 })
    expect((await load()).consumeLoginLaunch()).toBe(true)
  })

  it('shows the window on a normal launch, or when the setting is off', async () => {
    Object.assign(h, { on: true })
    expect((await load()).consumeLoginLaunch()).toBe(false)
    Object.assign(h, { on: false, atLogin: true, up: 40 })
    expect((await load()).consumeLoginLaunch()).toBe(false)
  })
})
