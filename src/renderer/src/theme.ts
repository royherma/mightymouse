import { CONFIG } from '../../shared/config'
import { APP_THEMES, THEME_APPEARANCE_PARAM, isAppThemeId, type AppThemeId } from '../../shared/config/theme-tokens'

const LIGHT_TOKENS = { ...CONFIG.THEME_TOKENS }
const listeners = new Set<() => void>()
const notify = (): void => listeners.forEach((fn) => fn())
const root = document.documentElement

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const fromUrl = new URLSearchParams(window.location.search).get(THEME_APPEARANCE_PARAM)
// The app rewrites its URL, so a reload loses the param; sessionStorage lives as long as the window.
if (fromUrl) sessionStorage.setItem(THEME_APPEARANCE_PARAM, fromUrl)
const stored = fromUrl ?? sessionStorage.getItem(THEME_APPEARANCE_PARAM)
let appTheme: AppThemeId = isAppThemeId(stored) ? stored : 'light'
let shownAppTheme = appTheme
// Must run at import, before any window module copies a token into a module-level const.
Object.assign(CONFIG.THEME_TOKENS, APP_THEMES[appTheme].tokens)

export function injectTheme(): void {
  for (const [key, val] of Object.entries(CONFIG.THEME_TOKENS)) {
    root.style.setProperty(`--${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`, val)
  }
  const dark = APP_THEMES[shownAppTheme].dark
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.appTheme = shownAppTheme
  root.style.colorScheme = dark ? 'dark' : 'light'
}

function showAppTheme(id: AppThemeId): void {
  shownAppTheme = id
  Object.assign(CONFIG.THEME_TOKENS, LIGHT_TOKENS, APP_THEMES[id].tokens)
  // The window blur only changes on commit, so a preview across light/dark paints an opaque backdrop.
  if (APP_THEMES[id].dark !== APP_THEMES[appTheme].dark) CONFIG.THEME_TOKENS.bg = CONFIG.THEME_TOKENS.windowBg
  injectTheme()
}

export const getAppTheme = (): AppThemeId => appTheme
export const previewAppTheme = (id: AppThemeId): void => showAppTheme(id)

export function setAppTheme(id: AppThemeId): void {
  appTheme = id
  sessionStorage.setItem(THEME_APPEARANCE_PARAM, id)
  showAppTheme(id)
  notify()
  void window.api.settingsSave({ appTheme: id })
}

export const TERMINAL_THEMES = {
  dark: { label: 'Dark', swatch: ['rgb(11,11,13)', 'rgb(222,222,226)', 'rgb(13,188,121)'] },
  midnight: { label: 'Midnight', swatch: ['rgb(0,0,0)', 'rgb(235,235,235)', 'rgb(242,140,63)'] },
  ocean: { label: 'Ocean', swatch: ['rgb(8,22,36)', 'rgb(200,220,240)', 'rgb(78,160,255)'] },
  espresso: { label: 'Espresso', swatch: ['rgb(30,24,20)', 'rgb(236,224,206)', 'rgb(230,170,90)'] },
  light: { label: 'Light', swatch: ['rgb(244,244,242)', 'rgb(33,33,30)', 'rgb(194,80,26)'] },
  paper: { label: 'Paper', swatch: ['rgb(246,239,226)', 'rgb(60,48,36)', 'rgb(176,90,40)'] },
  green: { label: 'Matrix', swatch: ['rgb(4,10,4)', 'rgb(90,255,120)', 'rgb(40,180,70)'] },
  amber: { label: 'Amber', swatch: ['rgb(12,8,2)', 'rgb(255,186,70)', 'rgb(200,120,20)'] }
}

const SF = '-apple-system, "SF Pro Display", system-ui, sans-serif, "Apple Color Emoji"'
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'

export const APP_FONTS = {
  system: { label: 'System', stack: SF },
  rounded: { label: 'Rounded', stack: `ui-rounded, "SF Pro Rounded", ${SF}` },
  inter: { label: 'Inter', stack: `"Inter Variable", ${SF}` },
  geist: { label: 'Geist', stack: `"Geist", ${SF}` },
  avenir: { label: 'Avenir', stack: `"Avenir Next", ${SF}` },
  serif: { label: 'Serif', stack: `ui-serif, "New York", Georgia, serif, "Apple Color Emoji"` },
  mono: { label: 'Mono', stack: `${MONO}, "Apple Color Emoji"` }
}

export const TERMINAL_FONTS = {
  sfmono: { label: 'SF Mono', stack: MONO },
  jetbrains: { label: 'JetBrains Mono', stack: `"JetBrains Mono Variable", ${MONO}` },
  geistmono: { label: 'Geist Mono', stack: `"Geist Mono", ${MONO}` },
  menlo: { label: 'Menlo', stack: `Menlo, ${MONO}` },
  monaco: { label: 'Monaco', stack: `Monaco, ${MONO}` },
  ptmono: { label: 'PT Mono', stack: `"PT Mono", ${MONO}` },
  courier: { label: 'Typewriter', stack: `"Courier New", Courier, ${MONO}` }
}

export const PANE_FOCUS_MODES = {
  classic: { label: 'Classic', swatch: ['rgb(20,20,22)', 'rgb(222,222,226)', 'rgb(194,80,26)'] },
  'dual-comet': { label: 'Dual Comet', swatch: ['rgb(20,20,22)', 'rgb(255,224,184)', 'rgb(242,140,63)'] },
  caution: { label: 'Caution Tape', swatch: ['rgb(24,24,27)', 'rgb(250,204,21)', 'rgb(250,204,21)'] },
  'mario-star': { label: 'Star Power', swatch: ['rgb(24,24,27)', 'rgb(255,204,0)', 'rgb(175,82,222)'] },
  fire: { label: 'Fire Rim', swatch: ['rgb(32,12,10)', 'rgb(253,224,71)', 'rgb(194,80,26)'] },
  matrix: { label: 'Matrix CRT', swatch: ['rgb(4,16,8)', 'rgb(0,255,102)', 'rgb(0,255,102)'] }
}

export const PANE_HEADERS = {
  light: { label: 'White', swatch: ['rgb(24,24,24)', 'rgb(250,250,249)', 'rgb(13,188,121)'] },
  terminal: { label: 'Same as terminal', swatch: ['rgb(24,24,24)', 'rgb(70,70,74)', 'rgb(13,188,121)'] }
}

export type TerminalThemeId = keyof typeof TERMINAL_THEMES
export type AppFontId = keyof typeof APP_FONTS
export type TerminalFontId = keyof typeof TERMINAL_FONTS
export type PaneFocusId = keyof typeof PANE_FOCUS_MODES
export type PaneHeaderId = keyof typeof PANE_HEADERS

const BUNDLED: Record<string, () => Promise<{ default: string }>> = {
  inter: () => import('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url'),
  jetbrains: () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url'),
  geist: () => import('./assets/fonts/Geist-Variable.woff2?url'),
  geistmono: () => import('./assets/fonts/GeistMono-Variable.woff2?url')
}
const BUNDLED_FAMILY: Record<string, string> = {
  inter: 'Inter Variable',
  jetbrains: 'JetBrains Mono Variable',
  geist: 'Geist',
  geistmono: 'Geist Mono'
}

function loadBundled(id: string): void {
  const load = BUNDLED[id]
  if (!load) return
  delete BUNDLED[id]
  void load().then(({ default: url }) =>
    new FontFace(BUNDLED_FAMILY[id], `url(${url})`, { weight: '100 900' }).load().then((f) => document.fonts.add(f))
  )
}

type Pref<T extends string> = { get: () => T; preview: (id: T) => void; set: (id: T) => void; fallback: T }

function localPref<T extends string>(key: string, table: Record<T, unknown>, fallback: T, show: (id: T) => void): Pref<T> {
  const valid = (v: string | null): v is T => v !== null && Object.hasOwn(table, v)
  const saved = localStorage.getItem(key)
  let value: T = valid(saved) ? saved : fallback
  show(value)
  window.addEventListener('storage', (e) => {
    if (e.key !== key || !valid(e.newValue)) return
    value = e.newValue
    show(value)
    notify()
  })
  return {
    fallback,
    get: () => value,
    preview: show,
    set: (id) => {
      value = id
      localStorage.setItem(key, id)
      show(id)
      notify()
    }
  }
}

const legacyLight = localStorage.getItem('mm-terminal-light') === '1'

export const terminalThemePref = localPref<TerminalThemeId>('mm-terminal-theme', TERMINAL_THEMES, legacyLight ? 'light' : 'dark', (id) => {
  root.dataset.terminal = id
})

export const appFontPref = localPref<AppFontId>('mm-app-font', APP_FONTS, 'system', (id) => {
  root.style.setProperty('--app-font', APP_FONTS[id].stack)
  loadBundled(id)
})

export const terminalFontPref = localPref<TerminalFontId>('mm-terminal-font', TERMINAL_FONTS, 'sfmono', (id) => {
  root.style.setProperty('--term-font', TERMINAL_FONTS[id].stack)
  loadBundled(id)
})

export const paneFocusPref = localPref<PaneFocusId>('mm-pane-focus', PANE_FOCUS_MODES, 'classic', (id) => {
  root.dataset.paneFocus = id
})

export const paneHeaderPref = localPref<PaneHeaderId>('mm-pane-header', PANE_HEADERS, 'light', (id) => {
  root.dataset.paneHeader = id
})

export const appThemePref: Pref<AppThemeId> = { get: getAppTheme, preview: previewAppTheme, set: setAppTheme, fallback: 'light' }
