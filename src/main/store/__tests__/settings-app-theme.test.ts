import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { isAppThemeId } from '../../../shared/config/theme-tokens'

const dir = mkdtempSync(join(tmpdir(), 'mm-settings-theme-'))
const file = join(dir, 'settings.json')

vi.mock('../paths', () => ({ PATHS: { SETTINGS_FILE: file, WHISPER_MODEL_DEFAULT: '/x', HISTORY: join(dir, 'h') } }))
vi.mock('../../platform', () => ({ resolveBinary: () => null }))
vi.mock('../prefs', () => ({ PREFS: { getOnboardingComplete: () => true } }))

async function settingsFrom(stored: Record<string, unknown>) {
  writeFileSync(file, JSON.stringify(stored))
  return (await import('../settings')).SETTINGS
}

describe('SETTINGS.appTheme reads the saved theme and migrates the old darkMode flag', () => {
  beforeEach(() => vi.resetModules())

  it('a saved theme wins over the legacy flag', async () => {
    const s = await settingsFrom({ appTheme: 'ocean', darkMode: false })
    expect(s.appTheme()).toBe('ocean')
    expect(s.darkMode()).toBe(true)
  })

  it('a user who turned dark mode off before themes existed stays on light', async () => {
    const s = await settingsFrom({ darkMode: false })
    expect(s.appTheme()).toBe('light')
    expect(s.darkMode()).toBe(false)
  })

  it('no theme and no flag lands on the default dark theme', async () => {
    const s = await settingsFrom({})
    expect(s.appTheme()).toBe('dark')
    expect(s.darkMode()).toBe(true)
  })

  it('an unknown theme id in the file falls back instead of being trusted', async () => {
    const s = await settingsFrom({ appTheme: 'solarized', darkMode: false })
    expect(s.appTheme()).toBe('light')
  })

  it('paper is a light theme', async () => {
    const s = await settingsFrom({ appTheme: 'paper' })
    expect(s.darkMode()).toBe(false)
  })
})

describe('isAppThemeId guards the settingsSave IPC patch', () => {
  it('accepts every real theme and rejects non-strings', () => {
    for (const id of ['light', 'paper', 'dark', 'midnight', 'ocean', 'dusk', 'matrix', 'amber']) expect(isAppThemeId(id)).toBe(true)
    expect(isAppThemeId(undefined)).toBe(false)
    expect(isAppThemeId(1)).toBe(false)
    expect(isAppThemeId('')).toBe(false)
  })
})
