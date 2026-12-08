import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ checkForUpdates: vi.fn(async () => null), error: vi.fn() }))

vi.mock('electron', () => ({
  app: { isPackaged: true, isInApplicationsFolder: () => true, getPath: () => '/tmp', getName: () => 'MightyMouse' },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {}
}))
vi.mock('electron-updater', () => ({ autoUpdater: { on: () => {}, checkForUpdates: h.checkForUpdates } }))
vi.mock('node:fs/promises', () => ({ rm: async () => {} }))
vi.mock('../analytics', () => ({ track: () => {}, trackError: () => {} }))
vi.mock('../store/prefs', () => ({ PREFS: { getLastSeenVersion: () => '0.0.0', setLastSeenVersion: () => {} } }))
vi.mock('../../shared/config', () => ({ CONFIG: { IS_STAGING: false, APP_VERSION: '0.0.0' } }))
vi.mock('../../shared/env', () => ({ devLog: { log: vi.fn(), warn: vi.fn(), error: h.error } }))

import { checkForUpdates } from '../updater'

const realPlatform = process.platform
const realResourcesPath = process.resourcesPath
let resources = ''

describe('update check on a copy with no app-update.yml', () => {
  beforeEach(() => {
    h.checkForUpdates.mockClear()
    h.error.mockClear()
    resources = mkdtempSync(join(tmpdir(), 'mm-updater-yml-'))
    Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    Object.defineProperty(process, 'resourcesPath', { value: realResourcesPath, configurable: true })
    rmSync(resources, { recursive: true })
  })

  it.each(['darwin', 'win32'])('on %s a self-built copy skips the check instead of erroring', async (platform) => {
    Object.defineProperty(process, 'platform', { value: platform })
    await checkForUpdates()
    expect(h.checkForUpdates).not.toHaveBeenCalled()
    expect(h.error).not.toHaveBeenCalled()
  })

  it('a released copy with app-update.yml still checks', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    writeFileSync(join(resources, 'app-update.yml'), 'provider: github\n')
    await checkForUpdates()
    expect(h.checkForUpdates).toHaveBeenCalledTimes(1)
  })
})
