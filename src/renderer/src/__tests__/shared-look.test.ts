// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_THEMES } from '../../../shared/config/theme-tokens'
import type { SharedLookPayload } from '../../../shared/types'

type Theme = typeof import('../theme')

let theme: Theme
let sendLook: (look: SharedLookPayload) => void

async function open(): Promise<void> {
  vi.resetModules()
  theme = await import('../theme')
}

const memoryStore = (): Storage => {
  const kept = new Map<string, string>()
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k)
  } as Storage
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStore())
  vi.stubGlobal('sessionStorage', memoryStore())
  vi.stubGlobal('FontFace', class { load = async (): Promise<unknown> => this })
  Object.assign(document, { fonts: { add: () => {} } })
  Object.assign(window, { api: { settingsSave: vi.fn(), onApplyLook: (cb: typeof sendLook) => (sendLook = cb) } })
  await open()
})

const MATRIX: SharedLookPayload = { appTheme: 'matrix', terminalTheme: 'green', appFont: 'mono', terminalFont: 'menlo', paneFocus: 'matrix', paneHeader: 'terminal' }

function openLooksPage(url: string): string {
  const html = readFileSync(resolve(__dirname, '../../../../web/looks/index.html'), 'utf8')
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('open-in-app'))
  ;(window as unknown as { happyDOM: { setURL: (u: string) => void } }).happyDOM.setURL(url)
  document.body.innerHTML = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
  new Function(script ?? 'throw new Error("no look script")')()
  return document.getElementById('open-in-app')?.getAttribute('href') ?? ''
}

describe('a look that arrives from a link', () => {
  it('applies every part, and it is still there after a restart', async () => {
    sendLook(MATRIX)
    expect(theme.getCurrentLook()).toEqual({ ...MATRIX, panePalette: 'off', paneWorld: 'off', highlights: 'sharp' })
    expect(window.api.settingsSave).toHaveBeenCalledWith({ appTheme: 'matrix' })
    await open()
    expect(theme.getCurrentLook()).toEqual({ ...MATRIX, panePalette: 'off', paneWorld: 'off', highlights: 'sharp' })
  })

  it('keeps my setting for each part that is missing or made up', () => {
    const before = theme.getCurrentLook()
    sendLook({ appTheme: 'constructor', terminalTheme: 'toString', appFont: '"; } body {', paneFocus: '__proto__', paneHeader: 'TERMINAL', terminalFont: 'menlo' })
    expect(theme.getCurrentLook()).toEqual({ ...before, terminalFont: 'menlo' })
  })

  it('a named look is saved under that name, an unnamed one is only applied', () => {
    const saved = (): string[] => theme.getThemePresets().filter((p) => !p.builtin).map((p) => p.name)
    sendLook(MATRIX)
    expect(saved()).toEqual([])
    sendLook({ ...MATRIX, name: ' Night shift ' })
    expect(saved()).toEqual(['Night shift'])
  })

  it('a link named like one of my saved looks leaves mine alone, and opening it twice saves it once', () => {
    const mine = theme.saveThemePreset('Work')!
    sendLook({ ...MATRIX, name: 'work' })
    sendLook({ ...MATRIX, name: 'work' })
    const saved = theme.getThemePresets().filter((p) => !p.builtin)
    expect(saved.map((p) => p.name)).toEqual(['Work', 'work 2'])
    expect(saved[0]).toEqual(mine)
    expect(theme.getActivePresetId()).toBe(saved[1].id)
  })

  it('the name of a shared look survives the website until the look is changed there', () => {
    const nameOf = (href: string | null): string | null => new URL(href ?? '').searchParams.get('name')
    expect(nameOf(openLooksPage(theme.buildShareLookUrl(MATRIX as ReturnType<Theme['getCurrentLook']>, 'Night shift')))).toBe('Night shift')
    document.querySelector<HTMLButtonElement>('#preset-bar button')!.click()
    expect(nameOf(document.getElementById('open-in-app')!.getAttribute('href'))).toBeNull()
  })

  it('the website offers every look the app can share, and its button opens the same one', () => {
    const base = theme.getCurrentLook()
    const tables = {
      appTheme: APP_THEMES,
      terminalTheme: theme.TERMINAL_THEMES,
      appFont: theme.APP_FONTS,
      terminalFont: theme.TERMINAL_FONTS,
      paneFocus: theme.PANE_FOCUS_MODES,
      paneHeader: theme.PANE_HEADERS
    }
    for (const [part, table] of Object.entries(tables)) {
      for (const id of Object.keys(table)) {
        const shared = theme.buildShareLookUrl({ ...base, [part]: id } as ReturnType<Theme['getCurrentLook']>)
        const button = openLooksPage(shared)
        expect(new URL(button).search, `${part}=${id}`).toBe(new URL(shared).search)
      }
    }
  })
})

describe('saved looks read back from disk', () => {
  it('drops broken entries and keeps the good one', async () => {
    const look = theme.getCurrentLook()
    localStorage.setItem(
      'mm-theme-presets',
      JSON.stringify([null, 'x', { id: 'a', name: ' ', look }, { id: 'b', name: 'Old', look: { ...look, appFont: 'comic' } }, { id: 'c', name: 'Good', look }])
    )
    await open()
    expect(theme.getThemePresets().filter((p) => !p.builtin).map((p) => p.name)).toEqual(['Good'])
  })

  it.each(['{', '{}', 'null'])('%s on disk leaves only the built-in looks', async (raw) => {
    localStorage.setItem('mm-theme-presets', raw)
    await open()
    expect(theme.getThemePresets().every((p) => p.builtin)).toBe(true)
  })
})

describe('my saved looks', () => {
  it('changing one part marks the look as modified until it is put back or updated', () => {
    const mine = theme.saveThemePreset('Mine')!
    expect([theme.getActivePresetId(), theme.getModifiedPresetId()]).toEqual([mine.id, null])
    theme.terminalFontPref.set('monaco')
    expect([theme.getActivePresetId(), theme.getModifiedPresetId()]).toEqual([null, mine.id])
    theme.updateThemePreset(mine.id)
    expect([theme.getActivePresetId(), theme.getModifiedPresetId()]).toEqual([mine.id, null])
  })

  it('deleting the look in use leaves the screen as it is, with nothing selected', () => {
    theme.appFontPref.set('serif')
    const mine = theme.saveThemePreset('Mine')!
    theme.deleteThemePreset(mine.id)
    expect(theme.getCurrentLook().appFont).toBe('serif')
    expect([theme.getActivePresetId(), theme.getModifiedPresetId()]).toEqual([null, null])
  })
})
