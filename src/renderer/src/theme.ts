import { CONFIG } from '../../shared/config'
import { APP_THEMES, THEME_APPEARANCE_PARAM, isAppThemeId, type AppThemeId } from '../../shared/config/theme-tokens'
import type { SharedLookPayload } from '../../shared/types'
import {
  applySharedStreamerExtras,
  getCommittedStreamerConfig,
  getStreamerConfig,
  patchStreamerConfig,
  type StreamerConfig
} from './streamer-mode'

const LIGHT_TOKENS = { ...CONFIG.THEME_TOKENS }
const listeners = new Set<() => void>()
const notify = (): void => listeners.forEach((fn) => fn())
const root = typeof document !== 'undefined' ? document.documentElement : null
const safeLocalStorage = typeof localStorage !== 'undefined' ? localStorage : null
const safeSessionStorage = typeof sessionStorage !== 'undefined' ? sessionStorage : null
const onWindowStorage = (fn: (e: StorageEvent) => void): void => {
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', fn)
  }
}

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const fromUrl = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get(THEME_APPEARANCE_PARAM) : null
// The app rewrites its URL, so a reload loses the param; sessionStorage lives as long as the window.
if (fromUrl) safeSessionStorage?.setItem(THEME_APPEARANCE_PARAM, fromUrl)
const stored = fromUrl ?? safeSessionStorage?.getItem(THEME_APPEARANCE_PARAM) ?? null
let appTheme: AppThemeId = isAppThemeId(stored) ? stored : 'light'
let shownAppTheme = appTheme
// Must run at import, before any window module copies a token into a module-level const.
Object.assign(CONFIG.THEME_TOKENS, APP_THEMES[appTheme].tokens)

export function injectTheme(): void {
  if (!root) return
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

export const PANE_PALETTES = {
  off: { label: 'Uniform', swatch: ['rgb(24,24,27)', 'rgb(64,64,70)', 'rgb(110,110,118)'] },
  tint: { label: 'Color Scan', swatch: ['rgb(18,28,44)', 'rgb(78,160,255)', 'rgb(52,214,140)'] },
  neon: { label: 'Cyber Neon', swatch: ['rgb(12,8,24)', 'rgb(0,240,255)', 'rgb(255,60,210)'] },
  pastel: { label: 'Soft Pastel', swatch: ['rgb(32,36,48)', 'rgb(164,208,255)', 'rgb(244,182,212)'] },
  warm: { label: 'Sunset Studio', swatch: ['rgb(34,20,16)', 'rgb(242,140,63)', 'rgb(232,102,118)'] },
  arcade: { label: '8-Bit Arcade', swatch: ['rgb(12,14,28)', 'rgb(255,214,40)', 'rgb(255,72,88)'] }
}

export const PANE_WORLDS = {
  off: { label: 'None', swatch: ['rgb(24,24,27)', 'rgb(64,64,70)', 'rgb(90,90,94)'] },
  'pixel-squad': { label: 'Pixel Squad', swatch: ['rgb(14,16,28)', 'rgb(96,232,255)', 'rgb(255,204,54)'] },
  'pixel-office': { label: 'Bit Desk', swatch: ['rgb(26,20,16)', 'rgb(242,178,74)', 'rgb(96,214,148)'] },
  'matrix-rain': { label: 'Matrix Rain', swatch: ['rgb(4,16,8)', 'rgb(74,246,108)', 'rgb(22,120,54)'] },
  blueprint: { label: 'Blueprint', swatch: ['rgb(10,24,44)', 'rgb(98,176,255)', 'rgb(186,222,255)'] },
  'crt-arcade': { label: 'CRT Arcade', swatch: ['rgb(16,10,24)', 'rgb(255,82,196)', 'rgb(72,240,255)'] }
}

export const HIGHLIGHT_STYLES = {
  sharp: { label: 'Sharp', swatch: ['rgb(24,24,24)', 'rgb(95,212,240)', 'rgb(242,178,74)'] },
  soft: { label: 'Soft', swatch: ['rgb(24,24,24)', 'rgb(180,150,255)', 'rgb(77,187,122)'] },
  marker: { label: 'Marker', swatch: ['rgb(24,24,24)', 'rgb(242,178,74)', 'rgb(242,178,74)'] },
  minimal: { label: 'Minimal', swatch: ['rgb(24,24,24)', 'rgb(148,163,184)', 'rgb(95,212,240)'] },
  vivid: { label: 'Vivid', swatch: ['rgb(24,24,24)', 'rgb(255,120,110)', 'rgb(77,187,122)'] },
  off: { label: 'Off', swatch: ['rgb(24,24,24)', 'rgb(90,90,94)', 'rgb(90,90,94)'] }
}

export type TerminalThemeId = keyof typeof TERMINAL_THEMES
export type AppFontId = keyof typeof APP_FONTS
export type TerminalFontId = keyof typeof TERMINAL_FONTS
export type PaneFocusId = keyof typeof PANE_FOCUS_MODES
export type PaneHeaderId = keyof typeof PANE_HEADERS
export type PanePaletteId = keyof typeof PANE_PALETTES
export type PaneWorldId = keyof typeof PANE_WORLDS
export type HighlightStyleId = keyof typeof HIGHLIGHT_STYLES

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
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return
  const load = BUNDLED[id]
  if (!load) return
  delete BUNDLED[id]
  void load().then(({ default: url }) =>
    new FontFace(BUNDLED_FAMILY[id], `url(${url})`, { weight: '100 900' }).load().then((f) => document.fonts.add(f))
  )
}

type Pref<T extends string> = { get: () => T; getShown?: () => T; preview: (id: T) => void; set: (id: T) => void; fallback: T }

function localPref<T extends string>(key: string, table: Record<T, unknown>, fallback: T, show: (id: T) => void): Pref<T> & { getShown: () => T } {
  const valid = (v: string | null): v is T => v !== null && Object.hasOwn(table, v)
  const saved = safeLocalStorage?.getItem(key) ?? null
  let value: T = valid(saved) ? saved : fallback
  let shown: T = value
  show(value)
  onWindowStorage((e) => {
    if (e.key !== key || !valid(e.newValue)) return
    value = e.newValue
    shown = value
    show(value)
    notify()
  })
  return {
    fallback,
    get: () => value,
    getShown: () => shown,
    preview: (id) => {
      const changed = shown !== id
      shown = id
      show(id)
      if (changed) notify()
    },
    set: (id) => {
      value = id
      shown = id
      safeLocalStorage?.setItem(key, id)
      show(id)
      notify()
    }
  }
}

const legacyLight = safeLocalStorage?.getItem('mm-terminal-light') === '1'

export const terminalThemePref = localPref<TerminalThemeId>('mm-terminal-theme', TERMINAL_THEMES, legacyLight ? 'light' : 'dark', (id) => {
  if (root) root.dataset.terminal = id
})

export const appFontPref = localPref<AppFontId>('mm-app-font', APP_FONTS, 'system', (id) => {
  root?.style.setProperty('--app-font', APP_FONTS[id].stack)
  root?.style.setProperty('--sidebar-font', id === 'system' ? 'system-ui' : 'var(--app-font)')
  loadBundled(id)
})

export const terminalFontPref = localPref<TerminalFontId>('mm-terminal-font', TERMINAL_FONTS, 'sfmono', (id) => {
  root?.style.setProperty('--term-font', TERMINAL_FONTS[id].stack)
  loadBundled(id)
})

export const paneFocusPref = localPref<PaneFocusId>('mm-pane-focus', PANE_FOCUS_MODES, 'classic', (id) => {
  if (root) root.dataset.paneFocus = id
})

export const paneHeaderPref = localPref<PaneHeaderId>('mm-pane-header', PANE_HEADERS, 'light', (id) => {
  if (root) root.dataset.paneHeader = id
})

export const panePalettePref = localPref<PanePaletteId>('mm-pane-palette', PANE_PALETTES, 'off', (id) => {
  if (root) root.dataset.panePalette = id
})

export const paneWorldPref = localPref<PaneWorldId>('mm-pane-world', PANE_WORLDS, 'off', (id) => {
  if (root) root.dataset.paneWorld = id
})

const LAST_HIGHLIGHT_STYLE_KEY = 'mm-highlight-style-last'

export const highlightStylePref = localPref<HighlightStyleId>('mm-highlight-style', HIGHLIGHT_STYLES, 'sharp', (id) => {
  if (root) root.dataset.highlights = id
  if (id !== 'off') {
    try {
      safeLocalStorage?.setItem(LAST_HIGHLIGHT_STYLE_KEY, id)
    } catch {
      return
    }
  }
})

export function setHighlightsEnabled(on: boolean): void {
  if (!on) {
    highlightStylePref.set('off')
    return
  }
  let saved: string | null = null
  try {
    saved = localStorage.getItem(LAST_HIGHLIGHT_STYLE_KEY)
  } catch {
    saved = null
  }
  const next: HighlightStyleId =
    saved && saved !== 'off' && Object.hasOwn(HIGHLIGHT_STYLES, saved)
      ? (saved as HighlightStyleId)
      : 'sharp'
  highlightStylePref.set(next)
}

export const appThemePref: Pref<AppThemeId> = { get: getAppTheme, preview: previewAppTheme, set: setAppTheme, fallback: 'light' }

export type ThemeLook = {
  appTheme: AppThemeId
  terminalTheme: TerminalThemeId
  appFont: AppFontId
  terminalFont: TerminalFontId
  paneFocus: PaneFocusId
  paneHeader: PaneHeaderId
  panePalette?: PanePaletteId
  paneWorld?: PaneWorldId
  highlights?: HighlightStyleId
}

export type ThemePreset = {
  id: string
  name: string
  look: ThemeLook
  streamer?: Partial<StreamerConfig>
  builtin?: boolean
}

const PRESETS_KEY = 'mm-theme-presets'
const SELECTED_PRESET_KEY = 'mm-theme-preset-selected'

const BUILTIN_PRESETS: ThemePreset[] = [
  {
    id: 'builtin:default',
    name: 'Default',
    builtin: true,
    look: { appTheme: 'light', terminalTheme: 'dark', appFont: 'system', terminalFont: 'sfmono', paneFocus: 'classic', paneHeader: 'light' }
  },
  {
    id: 'builtin:dark',
    name: 'Dark',
    builtin: true,
    look: { appTheme: 'dark', terminalTheme: 'dark', appFont: 'system', terminalFont: 'sfmono', paneFocus: 'classic', paneHeader: 'light' }
  },
  {
    id: 'builtin:matrix',
    name: 'Matrix',
    builtin: true,
    look: { appTheme: 'matrix', terminalTheme: 'green', appFont: 'mono', terminalFont: 'sfmono', paneFocus: 'matrix', paneHeader: 'terminal' }
  },
  {
    id: 'builtin:studio',
    name: 'Studio',
    builtin: true,
    look: { appTheme: 'ocean', terminalTheme: 'ocean', appFont: 'geist', terminalFont: 'jetbrains', paneFocus: 'dual-comet', paneHeader: 'terminal' }
  }
]

const hasKey = <T extends Record<string, unknown>>(table: T, v: unknown): v is keyof T => typeof v === 'string' && Object.hasOwn(table, v)

function parseCustomPresets(raw: string | null): ThemePreset[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: ThemePreset[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const { id, name, look } = item as Record<string, unknown>
      if (typeof id !== 'string' || typeof name !== 'string' || !name.trim() || !look || typeof look !== 'object') continue
      const l = look as Record<string, unknown>
      if (
        !isAppThemeId(l.appTheme) ||
        !hasKey(TERMINAL_THEMES, l.terminalTheme) ||
        !hasKey(APP_FONTS, l.appFont) ||
        !hasKey(TERMINAL_FONTS, l.terminalFont) ||
        !hasKey(PANE_FOCUS_MODES, l.paneFocus) ||
        !hasKey(PANE_HEADERS, l.paneHeader)
      ) continue
      const streamer = item && typeof (item as Record<string, unknown>).streamer === 'object' && (item as Record<string, unknown>).streamer !== null
        ? ((item as Record<string, unknown>).streamer as Partial<StreamerConfig>)
        : undefined
      out.push({
        id,
        name: name.trim(),
        look: {
          appTheme: l.appTheme,
          terminalTheme: l.terminalTheme,
          appFont: l.appFont,
          terminalFont: l.terminalFont,
          paneFocus: l.paneFocus,
          paneHeader: l.paneHeader,
          ...(hasKey(PANE_PALETTES, l.panePalette) ? { panePalette: l.panePalette } : {}),
          ...(hasKey(PANE_WORLDS, l.paneWorld) ? { paneWorld: l.paneWorld } : {}),
          ...(hasKey(HIGHLIGHT_STYLES, l.highlights) ? { highlights: l.highlights } : {})
        },
        ...(streamer ? { streamer } : {})
      })
    }
    return out
  } catch {
    return []
  }
}

let customPresets: ThemePreset[] = parseCustomPresets(safeLocalStorage?.getItem(PRESETS_KEY) ?? null)
let allPresets: readonly ThemePreset[] = [...BUILTIN_PRESETS, ...customPresets]
let selectedCustomPresetId: string | null = safeLocalStorage?.getItem(SELECTED_PRESET_KEY) ?? null
if (selectedCustomPresetId && !customPresets.some((p) => p.id === selectedCustomPresetId)) selectedCustomPresetId = null

function setSelectedCustomPresetId(id: string | null): void {
  selectedCustomPresetId = id
  if (id) safeLocalStorage?.setItem(SELECTED_PRESET_KEY, id)
  else safeLocalStorage?.removeItem(SELECTED_PRESET_KEY)
}

function persistCustomPresets(next: ThemePreset[]): void {
  customPresets = next
  allPresets = [...BUILTIN_PRESETS, ...customPresets]
  if (selectedCustomPresetId && !customPresets.some((p) => p.id === selectedCustomPresetId)) {
    setSelectedCustomPresetId(null)
  }
  safeLocalStorage?.setItem(PRESETS_KEY, JSON.stringify(customPresets))
  notify()
}

onWindowStorage((e) => {
  if (e.key === PRESETS_KEY) {
    customPresets = parseCustomPresets(e.newValue)
    allPresets = [...BUILTIN_PRESETS, ...customPresets]
    if (selectedCustomPresetId && !customPresets.some((p) => p.id === selectedCustomPresetId)) {
      selectedCustomPresetId = null
    }
    notify()
  } else if (e.key === SELECTED_PRESET_KEY) {
    selectedCustomPresetId = e.newValue && customPresets.some((p) => p.id === e.newValue) ? e.newValue : null
    notify()
  }
})

export function getCurrentLook(): ThemeLook {
  return {
    appTheme: appThemePref.get(),
    terminalTheme: terminalThemePref.get(),
    appFont: appFontPref.get(),
    terminalFont: terminalFontPref.get(),
    paneFocus: paneFocusPref.get(),
    paneHeader: paneHeaderPref.get(),
    panePalette: panePalettePref.get(),
    paneWorld: paneWorldPref.get(),
    highlights: highlightStylePref.get()
  }
}

function looksEqual(a: ThemeLook, b: ThemeLook): boolean {
  return (
    a.appTheme === b.appTheme &&
    a.terminalTheme === b.terminalTheme &&
    a.appFont === b.appFont &&
    a.terminalFont === b.terminalFont &&
    a.paneFocus === b.paneFocus &&
    a.paneHeader === b.paneHeader &&
    (a.panePalette === undefined || b.panePalette === undefined || a.panePalette === b.panePalette) &&
    (a.paneWorld === undefined || b.paneWorld === undefined || a.paneWorld === b.paneWorld) &&
    (a.highlights ?? 'sharp') === (b.highlights ?? 'sharp')
  )
}

export const getThemePresets = (): readonly ThemePreset[] => allPresets

export function getActivePresetId(): string | null {
  const cur = getCurrentLook()
  if (selectedCustomPresetId) {
    const selected = customPresets.find((p) => p.id === selectedCustomPresetId)
    if (selected && looksEqual(selected.look, cur)) return selected.id
  }
  return allPresets.find((p) => looksEqual(p.look, cur))?.id ?? null
}

export function getModifiedPresetId(): string | null {
  if (!selectedCustomPresetId) return null
  const selected = customPresets.find((p) => p.id === selectedCustomPresetId)
  if (!selected) return null
  return looksEqual(selected.look, getCurrentLook()) ? null : selected.id
}

export function previewThemeLook(look: ThemeLook): void {
  appThemePref.preview(look.appTheme)
  terminalThemePref.preview(look.terminalTheme)
  appFontPref.preview(look.appFont)
  terminalFontPref.preview(look.terminalFont)
  paneFocusPref.preview(look.paneFocus)
  paneHeaderPref.preview(look.paneHeader)
  if (look.panePalette !== undefined) panePalettePref.preview(look.panePalette)
  if (look.paneWorld !== undefined) paneWorldPref.preview(look.paneWorld)
  highlightStylePref.preview(look.highlights ?? 'sharp')
}

export function applyThemeLook(look: ThemeLook): void {
  appThemePref.set(look.appTheme)
  terminalThemePref.set(look.terminalTheme)
  appFontPref.set(look.appFont)
  terminalFontPref.set(look.terminalFont)
  paneFocusPref.set(look.paneFocus)
  paneHeaderPref.set(look.paneHeader)
  if (look.panePalette !== undefined) panePalettePref.set(look.panePalette)
  if (look.paneWorld !== undefined) paneWorldPref.set(look.paneWorld)
  highlightStylePref.set(look.highlights ?? 'sharp')
}

export function applyThemePreset(preset: ThemePreset): void {
  setSelectedCustomPresetId(preset.builtin ? null : preset.id)
  applyThemeLook(preset.look)
  if (preset.streamer) {
    const { shipCount, goalStartedAt } = getCommittedStreamerConfig()
    patchStreamerConfig({ ...preset.streamer, shipCount, goalStartedAt })
  }
}

export function updateThemePreset(id: string): ThemePreset | null {
  const existing = customPresets.find((p) => p.id === id)
  if (!existing) return null
  const currentStreamer = getStreamerConfig()
  const updated: ThemePreset = {
    ...existing,
    look: getCurrentLook(),
    ...(currentStreamer.enabled ? { streamer: currentStreamer } : {})
  }
  setSelectedCustomPresetId(updated.id)
  persistCustomPresets(customPresets.map((p) => (p.id === id ? updated : p)))
  return updated
}

export function saveThemePreset(rawName: string): ThemePreset | null {
  const name = rawName.trim()
  if (!name) return null
  const look = getCurrentLook()
  const currentStreamer = getStreamerConfig()
  const streamer = currentStreamer.enabled ? currentStreamer : undefined
  const key = name.toLowerCase()
  const existing = customPresets.find((p) => p.name.toLowerCase() === key)
  if (existing) {
    const updated: ThemePreset = { ...existing, name, look, ...(streamer ? { streamer } : {}) }
    setSelectedCustomPresetId(updated.id)
    persistCustomPresets(customPresets.map((p) => (p.id === existing.id ? updated : p)))
    return updated
  }
  const created: ThemePreset = { id: `custom:${Date.now()}`, name, look, ...(streamer ? { streamer } : {}) }
  setSelectedCustomPresetId(created.id)
  persistCustomPresets([...customPresets, created])
  return created
}

export function deleteThemePreset(id: string): void {
  const next = customPresets.filter((p) => p.id !== id)
  if (next.length !== customPresets.length) persistCustomPresets(next)
}

const DEMO_MODE_KEY = 'mm-demo-mode'
const SHARE_LOOK_ORIGIN = 'https://getmightymouse.com/looks/'

let demoMode = safeLocalStorage?.getItem(DEMO_MODE_KEY) === '1'
const applyDemoMode = (on: boolean): void => {
  if (root) root.dataset.demoMode = on ? 'on' : 'off'
}
applyDemoMode(demoMode)

onWindowStorage((e) => {
  if (e.key !== DEMO_MODE_KEY) return
  demoMode = e.newValue === '1'
  applyDemoMode(demoMode)
  notify()
})

export const getDemoMode = (): boolean => demoMode

export function setDemoMode(on: boolean): void {
  demoMode = on
  localStorage.setItem(DEMO_MODE_KEY, on ? '1' : '0')
  applyDemoMode(on)
  notify()
}

export const toggleDemoMode = (): void => setDemoMode(!demoMode)

export function buildShareLookUrl(look: ThemeLook = getCurrentLook(), name?: string): string {
  const params = new URLSearchParams({
    app: look.appTheme,
    term: look.terminalTheme,
    font: look.appFont,
    tfont: look.terminalFont,
    focus: look.paneFocus,
    header: look.paneHeader
  })
  if (look.panePalette && look.panePalette !== 'off') params.set('palette', look.panePalette)
  if (look.paneWorld && look.paneWorld !== 'off') params.set('world', look.paneWorld)
  const cleanName = name?.trim()
  if (cleanName) params.set('name', cleanName.slice(0, 28))
  return `${SHARE_LOOK_ORIGIN}?${params.toString()}`
}

function unusedPresetName(name: string): string {
  const taken = new Set(customPresets.map((p) => p.name.toLowerCase()))
  let candidate = name
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} ${n}`
  return candidate
}

export function applySharedLook(payload: SharedLookPayload): void {
  const cur = getCurrentLook()
  const next: ThemeLook = {
    appTheme: isAppThemeId(payload.appTheme) ? payload.appTheme : cur.appTheme,
    terminalTheme: hasKey(TERMINAL_THEMES, payload.terminalTheme) ? payload.terminalTheme : cur.terminalTheme,
    appFont: hasKey(APP_FONTS, payload.appFont) ? payload.appFont : cur.appFont,
    terminalFont: hasKey(TERMINAL_FONTS, payload.terminalFont) ? payload.terminalFont : cur.terminalFont,
    paneFocus: hasKey(PANE_FOCUS_MODES, payload.paneFocus) ? payload.paneFocus : cur.paneFocus,
    paneHeader: hasKey(PANE_HEADERS, payload.paneHeader) ? payload.paneHeader : cur.paneHeader,
    panePalette: hasKey(PANE_PALETTES, payload.panePalette) ? payload.panePalette : cur.panePalette,
    paneWorld: hasKey(PANE_WORLDS, payload.paneWorld) ? payload.paneWorld : cur.paneWorld
  }
  applyThemeLook(next)
  applySharedStreamerExtras(payload)
  const name = payload.name?.trim()
  if (!name) return
  const same = customPresets.find((p) => looksEqual(p.look, next))
  if (same) setSelectedCustomPresetId(same.id)
  else saveThemePreset(unusedPresetName(name))
}

if (typeof window !== 'undefined' && typeof window.api?.onApplyLook === 'function') {
  window.api.onApplyLook(applySharedLook)
}
