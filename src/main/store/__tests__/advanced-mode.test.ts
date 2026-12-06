import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG } from '../../../shared/config'

const HOME = mkdtempSync(join(tmpdir(), 'mm-advanced-'))
const appDir = join(HOME, CONFIG.APP_NAME)
mkdirSync(appDir, { recursive: true })

vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os')
  return { ...actual, homedir: () => HOME }
})
vi.mock('../../platform', () => ({ resolveBinary: () => null }))

async function load(): Promise<{ SETTINGS: typeof import('../settings').SETTINGS }> {
  vi.resetModules()
  const { SETTINGS } = await import('../settings')
  return { SETTINGS }
}

describe('SETTINGS.advancedMode', () => {
  beforeEach(() => {
    for (const f of readdirSync(appDir)) rmSync(join(appDir, f), { recursive: true, force: true })
  })
  afterEach(() => vi.unstubAllEnvs())
  afterAll(() => rmSync(HOME, { recursive: true, force: true }))

  it('fresh install with no history and onboarding not done is on', async () => {
    const { SETTINGS } = await load()
    expect(SETTINGS.advancedMode()).toBe(true)
  })

  it('a stored off from the removed switch no longer hides coding agents', async () => {
    const { SETTINGS } = await load()
    SETTINGS.set({ advancedMode: false })
    expect(SETTINGS.advancedMode()).toBe(true)
  })

  it('MM_INSTANCE=devtest is on too, so test copies show what users see', async () => {
    vi.stubEnv('MM_INSTANCE', 'devtest')
    const { SETTINGS } = await load()
    expect(SETTINGS.advancedMode()).toBe(true)
  })
})
