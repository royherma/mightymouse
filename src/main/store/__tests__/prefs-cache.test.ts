import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG } from '../../../shared/config'

const HOME = mkdtempSync(join(tmpdir(), 'mm-prefs-cache-'))
const appDir = join(HOME, CONFIG.APP_NAME)
mkdirSync(appDir, { recursive: true })

vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os')
  return { ...actual, homedir: () => HOME }
})

let PREFS: typeof import('../prefs').PREFS
let PATHS: typeof import('../paths').PATHS

beforeAll(async () => {
  vi.stubEnv('VITEST', '')
  vi.resetModules()
  PREFS = (await import('../prefs')).PREFS
  PATHS = (await import('../paths')).PATHS
})

afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(HOME, { recursive: true, force: true })
})

describe('PREFS with the in-memory cache on (as in the shipped app)', () => {
  it('a write after a "file missing" read is seen by the next read', () => {
    expect(PREFS.getTourSeen()).toBe(false)
    PREFS.setTourSeen(true)
    expect(PREFS.getTourSeen()).toBe(true)
    expect(readFileSync(PATHS.TOUR_SEEN, 'utf-8')).toBe('1')
  })

  it('a later write replaces the cached value', () => {
    PREFS.setTourSeen(true)
    expect(PREFS.getTourSeen()).toBe(true)
    PREFS.setTourSeen(false)
    expect(PREFS.getTourSeen()).toBe(false)
  })

  it('clearing deletes the file and the cached value together', () => {
    PREFS.setPendingAuthEmail('ada@example.com')
    expect(PREFS.getPendingAuthEmail()).toBe('ada@example.com')
    PREFS.clearPendingAuthEmail()
    expect(existsSync(PATHS.PENDING_AUTH_EMAIL)).toBe(false)
    expect(PREFS.getPendingAuthEmail()).toBe('')
    PREFS.setPendingAuthEmail('grace@example.com')
    expect(PREFS.getPendingAuthEmail()).toBe('grace@example.com')
  })

  it('a value already on disk at start is read once and returned', () => {
    writeFileSync(PATHS.BROADCAST_BLUR_STYLE_PREF, 'strong')
    expect(PREFS.getBroadcastBlurStyle()).toBe('strong')
  })

  it('a write that fails leaves the old value in place instead of pretending it saved', () => {
    PREFS.setBroadcastWhitelist('youtube.com')
    expect(PREFS.getBroadcastWhitelist()).toBe('youtube.com')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    rmSync(appDir, { recursive: true, force: true })
    PREFS.setBroadcastWhitelist('evil.example')
    mkdirSync(appDir, { recursive: true })
    expect(err).toHaveBeenCalled()
    err.mockRestore()
    expect(PREFS.getBroadcastWhitelist()).toBe('youtube.com')
  })
})

describe('broadcast shield prefs', () => {
  it('blur style defaults to auto, keeps strong and fake, and refuses anything else', () => {
    rmSync(PATHS.BROADCAST_BLUR_STYLE_PREF, { force: true })
    vi.resetModules()
    return import('../prefs').then(({ PREFS: fresh }) => {
      expect(fresh.getBroadcastBlurStyle()).toBe('auto')
      fresh.setBroadcastBlurStyle('fake')
      expect(fresh.getBroadcastBlurStyle()).toBe('fake')
      fresh.setBroadcastBlurStyle('nuclear' as never)
      expect(fresh.getBroadcastBlurStyle()).toBe('auto')
      expect(readFileSync(PATHS.BROADCAST_BLUR_STYLE_PREF, 'utf-8')).toBe('auto')
    })
  })

  it('display shield defaults on and auto-detect defaults off', async () => {
    rmSync(PATHS.BROADCAST_DISPLAY_SHIELD_PREF, { force: true })
    rmSync(PATHS.BROADCAST_AUTO_DETECT_PREF, { force: true })
    vi.resetModules()
    const { PREFS: fresh } = await import('../prefs')
    expect(fresh.getBroadcastDisplayShield()).toBe(true)
    expect(fresh.getBroadcastAutoDetect()).toBe(false)
    fresh.setBroadcastDisplayShield(false)
    fresh.setBroadcastAutoDetect(true)
    expect(fresh.getBroadcastDisplayShield()).toBe(false)
    expect(fresh.getBroadcastAutoDetect()).toBe(true)
  })
})
