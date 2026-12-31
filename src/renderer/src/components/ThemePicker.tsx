import { CSSProperties, JSX, ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Check, Crosshair, Plus, RotateCcw, Save, Share2, Shield, Volume2, VolumeX, X } from 'lucide-react'
import { Button } from './Button'
import {
  TACTILE_CHARGE_SOUNDS,
  cycleTactileChargeSound,
  cycleTactileLayout,
  cycleTactileSize,
  getTactilePrefs,
  stepTactileSize,
  subscribeTactileMode,
  toggleTactileCrosshair,
  toggleTactileEmojis,
  toggleTactileFx,
  toggleTactileMode,
  toggleTactileNumbers,
  toggleTactileSound
} from '../tactile-mode'
import {
  getBroadcastMode,
  subscribeStreamer,
  toggleBroadcastMode
} from '../streamer-mode'
import { APP_THEMES } from '../../../shared/config/theme-tokens'
import {
  APP_FONTS,
  HIGHLIGHT_STYLES,
  PANE_FOCUS_MODES,
  PANE_HEADERS,
  PANE_PALETTES,
  PANE_WORLDS,
  TERMINAL_FONTS,
  TERMINAL_THEMES,
  appFontPref,
  appThemePref,
  applyThemePreset,
  buildShareLookUrl,
  deleteThemePreset,
  getActivePresetId,
  getCurrentLook,
  getModifiedPresetId,
  getThemePresets,
  highlightStylePref,
  paneFocusPref,
  paneHeaderPref,
  panePalettePref,
  paneWorldPref,
  previewThemeLook,
  saveThemePreset,
  subscribeTheme,
  terminalFontPref,
  terminalThemePref,
  updateThemePreset,
  type ThemePreset
} from '../theme'
import './ThemePicker.css'

const CLOSE_DELAY_MS = 220
const OPEN_DELAY_MS = 1000
const MENU_WIDTH = 404

type Kind = 'app' | 'terminal' | 'look'
type Option = { id: string; label: string; swatch?: string[]; font?: string }
type Pref = { get: () => string; preview: (id: never) => void; set: (id: never) => void; fallback: string }
type Group = { title: string; options: Option[]; pref: Pref }

const swatches = (t: Record<string, { label: string; swatch: string[] }>): Option[] =>
  Object.entries(t).map(([id, v]) => ({ id, label: v.label, swatch: v.swatch }))
const defaultFirst = (g: Group): Option[] => [...g.options].sort((a, b) => Number(b.id === g.pref.fallback) - Number(a.id === g.pref.fallback))
const fonts = (t: Record<string, { label: string; stack: string }>): Option[] =>
  Object.entries(t).map(([id, v]) => ({ id, label: v.label, font: v.stack }))

const APP_THEME: Group = { title: 'Theme', options: swatches(APP_THEMES), pref: appThemePref }
const APP_FONT: Group = { title: 'Font', options: fonts(APP_FONTS), pref: appFontPref }
const PANE_FOCUS: Group = { title: 'Pane focus', options: swatches(PANE_FOCUS_MODES), pref: paneFocusPref }
const PANE_PALETTE: Group = { title: 'Pane colors', options: swatches(PANE_PALETTES), pref: panePalettePref }
const PANE_WORLD: Group = { title: 'Pane world', options: swatches(PANE_WORLDS), pref: paneWorldPref }
const TERMINAL_COLOURS: Group = { title: 'Colours', options: swatches(TERMINAL_THEMES), pref: terminalThemePref }
const PANE_HEADER: Group = { title: 'Pane header', options: swatches(PANE_HEADERS), pref: paneHeaderPref }
const HIGHLIGHT_STYLE: Group = { title: 'Highlights', options: swatches(HIGHLIGHT_STYLES), pref: highlightStylePref }

const COLUMNS: Record<Kind, Group[][]> = {
  app: [[APP_THEME], [APP_FONT], [PANE_FOCUS, PANE_HEADER]],
  terminal: [[TERMINAL_COLOURS], [{ title: 'Font', options: fonts(TERMINAL_FONTS), pref: terminalFontPref }], [HIGHLIGHT_STYLE]],
  look: [[{ ...APP_THEME, title: 'App theme' }], [{ ...TERMINAL_COLOURS, title: 'Terminals' }], [APP_FONT], [PANE_FOCUS, PANE_HEADER], [HIGHLIGHT_STYLE]]
}
const GROUPS = Object.fromEntries(Object.entries(COLUMNS).map(([k, cols]) => [k, cols.flat()])) as Record<Kind, Group[]>
const EXTRA_PREFS: Pref[] = [panePalettePref as Pref, paneWorldPref as Pref]
const changed = (kind: Kind): boolean =>
  GROUPS[kind].some((g) => g.pref.get() !== g.pref.fallback) ||
  (kind === 'look' && EXTRA_PREFS.some((p) => p.get() !== p.fallback))
const resetAll = (kind: Kind): void => {
  GROUPS[kind].forEach((g) => commit(g, g.pref.fallback))
  if (kind === 'look') EXTRA_PREFS.forEach((p) => (p.set as (id: string) => void)(p.fallback))
}

const preview = (g: Group, id: string): void => (g.pref.preview as (id: string) => void)(id)
const commit = (g: Group, id: string): void => (g.pref.set as (id: string) => void)(id)
const revertPreviews = (kind: Kind): void => {
  if (kind === 'look' || kind === 'app') {
    previewThemeLook(getCurrentLook())
    return
  }
  GROUPS[kind].forEach((g) => preview(g, g.pref.get()))
}

const presetSwatch = (preset: ThemePreset): string[] => {
  const pal = preset.look.panePalette && preset.look.panePalette !== 'off' ? PANE_PALETTES[preset.look.panePalette] : null
  const world = preset.look.paneWorld && preset.look.paneWorld !== 'off' ? PANE_WORLDS[preset.look.paneWorld] : null
  return [
    APP_THEMES[preset.look.appTheme].swatch[0],
    pal ? pal.swatch[1] : world ? world.swatch[1] : TERMINAL_THEMES[preset.look.terminalTheme].swatch[1],
    pal ? pal.swatch[2] : world ? world.swatch[2] : APP_THEMES[preset.look.appTheme].swatch[2]
  ]
}

export function ThemeSwatch({ swatch, className }: { swatch: string[]; className?: string }): JSX.Element {
  const [bg, fg, accent] = swatch
  return (
    <span className={`theme-swatch ${className ?? ''}`} style={{ background: bg }}>
      <span style={{ background: fg }} />
      <span style={{ background: accent }} />
    </span>
  )
}

function PresetStrip(): JSX.Element {
  const presets = useSyncExternalStore(subscribeTheme, getThemePresets)
  const activeId = useSyncExternalStore(subscribeTheme, getActivePresetId)
  const modifiedId = useSyncExternalStore(subscribeTheme, getModifiedPresetId)
  const modifiedPreset = modifiedId ? presets.find((p) => p.id === modifiedId) ?? null : null
  const [naming, setNaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const copyTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const shareLook = (): void => {
    const activePreset = activeId ? presets.find((p) => p.id === activeId && !p.builtin) : null
    const url = buildShareLookUrl(getCurrentLook(), activePreset?.name)
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(true)
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800)
    })
  }

  useEffect(() => {
    if (naming) inputRef.current?.focus()
  }, [naming])

  const submit = (): void => {
    const saved = saveThemePreset(draftName)
    if (!saved) return
    setDraftName('')
    setNaming(false)
  }

  return (
    <div className="theme-presets">
      <div className="theme-presets-head">
        <div className="theme-picker-title">Presets</div>
        {naming ? (
          <form
            className="theme-preset-form"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <input
              ref={inputRef}
              type="text"
              className="theme-preset-input"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setNaming(false)
                  setDraftName('')
                }
              }}
              placeholder="Name (e.g. Demo)"
              maxLength={28}
              aria-label="Preset name"
            />
            <Button variant="bare" type="submit" className="theme-preset-confirm" disabled={!draftName.trim()}>
              Save
            </Button>
            <Button
              variant="bare"
              className="theme-preset-cancel"
              onClick={() => {
                setNaming(false)
                setDraftName('')
              }}
              aria-label="Cancel"
            >
              <X size={12} />
            </Button>
          </form>
        ) : (
          <div className="theme-presets-actions">
            {modifiedPreset && (
              <Button
                variant="bare"
                className="theme-preset-update-btn"
                onClick={() => updateThemePreset(modifiedPreset.id)}
                title={`Update ${modifiedPreset.name} with current settings`}
              >
                <Save size={12} />
                Update {modifiedPreset.name}
              </Button>
            )}
            <Button variant="bare" className="theme-preset-save-btn" onClick={shareLook} title="Copy a link to share this look">
              {copied ? <Check size={12} /> : <Share2 size={12} />}
              {copied ? 'Link copied' : 'Share look'}
            </Button>
            <Button variant="bare" className="theme-preset-save-btn" onClick={() => setNaming(true)}>
              <Plus size={12} />
              {modifiedPreset ? 'Save as new' : 'Save current'}
            </Button>
          </div>
        )}
      </div>
      <div className="theme-presets-list" onMouseLeave={() => previewThemeLook(getCurrentLook())}>
        {presets.map((p) => {
          const active = activeId === p.id
          const modified = modifiedId === p.id
          return (
            <div key={p.id} className="theme-preset-chip" data-active={active} data-modified={modified} data-custom={!p.builtin}>
              <Button
                variant="bare"
                className="theme-preset-apply"
                onMouseEnter={() => previewThemeLook(p.look)}
                onFocus={() => previewThemeLook(p.look)}
                onClick={() => applyThemePreset(p)}
              >
                <ThemeSwatch swatch={presetSwatch(p)} className="theme-preset-swatch" />
                <span>{p.name}</span>
                {active && <Check size={12} className="theme-option-check" />}
                {modified && <span className="theme-preset-dirty" title="Unsaved changes" />}
              </Button>
              {!p.builtin && (
                <Button
                  variant="bare"
                  className="theme-preset-delete"
                  onClick={() => deleteThemePreset(p.id)}
                  title={`Delete ${p.name}`}
                  aria-label={`Delete ${p.name}`}
                >
                  <X size={11} />
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function HighlightPreview(): JSX.Element {
  return (
    <div className="theme-hl-preview agent-screen" data-hl-on="" aria-hidden>
      <div className="agent-screen-line" data-hl-kind="callout" data-hl-tone="green" data-hl-edge="solo">
        ✅ Shipped <span data-hl-inline="pill" data-hl-tone="blue">app.dev</span>
      </div>
      <div className="agent-screen-line" data-hl-kind="callout" data-hl-tone="amber" data-hl-edge="solo">
        ⚠️ Action <span data-hl-inline="metric" data-hl-tone="amber">60%</span>
      </div>
      <div className="agent-screen-line">
        • <span data-hl-inline="topic" data-hl-tone="purple">Topic</span>{' '}
        <span data-hl-inline="pill" data-hl-tone="green">18efe57</span>
      </div>
    </div>
  )
}

function GroupOptions({ group }: { group: Group }): JSX.Element {
  const current = useSyncExternalStore(subscribeTheme, group.pref.get)
  return (
    <div className="theme-options" role="radiogroup" aria-label={group.title} onMouseLeave={() => preview(group, group.pref.get())}>
      <div className="theme-picker-title">{group.title}</div>
      {defaultFirst(group).map((o) => (
        <Button
          key={o.id}
          variant="bare"
          role="radio"
          aria-checked={current === o.id}
          className="theme-option"
          onMouseEnter={() => preview(group, o.id)}
          onFocus={() => preview(group, o.id)}
          onClick={() => commit(group, o.id)}
        >
          {o.swatch ? <ThemeSwatch swatch={o.swatch} /> : <span className="theme-font-sample" style={{ fontFamily: o.font }}>Aa</span>}
          <span className="theme-option-label" style={o.font ? { fontFamily: o.font } : undefined}>{o.label}</span>
          {current === o.id && <Check size={14} className="theme-option-check" />}
        </Button>
      ))}
      {group.pref === highlightStylePref && <HighlightPreview />}
    </div>
  )
}

function PaneLayerStrip({ group }: { group: Group }): JSX.Element {
  const current = useSyncExternalStore(subscribeTheme, group.pref.get)
  return (
    <div
      className="theme-layer-row"
      role="radiogroup"
      aria-label={group.title}
      onMouseLeave={() => preview(group, group.pref.get())}
    >
      <div className="theme-picker-title theme-layer-label">{group.title}</div>
      <div className="theme-presets-list">
        {group.options.map((o) => {
          const active = current === o.id
          return (
            <div key={o.id} className="theme-preset-chip" data-active={active}>
              <Button
                variant="bare"
                role="radio"
                aria-checked={active}
                className="theme-preset-apply"
                onMouseEnter={() => preview(group, o.id)}
                onFocus={() => preview(group, o.id)}
                onClick={() => commit(group, o.id)}
              >
                {o.swatch && <ThemeSwatch swatch={o.swatch} className="theme-preset-swatch" />}
                <span>{o.label}</span>
                {active && <Check size={12} className="theme-option-check" />}
              </Button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function ThemeOptions({ kind }: { kind: Kind }): JSX.Element {
  const columns = COLUMNS[kind]
  const isChanged = useSyncExternalStore(subscribeTheme, () => changed(kind))
  const broadcastMode = useSyncExternalStore(subscribeStreamer, getBroadcastMode, getBroadcastMode)
  const tactilePrefs = useSyncExternalStore(subscribeTactileMode, getTactilePrefs, getTactilePrefs)
  return (
    <div className="theme-groups" style={{ '--theme-cols': columns.length } as CSSProperties}>
      {(kind === 'look' || kind === 'app') && <PresetStrip />}
      {columns.map((col) => (
        <div key={col[0].title} className="theme-column">
          {col.map((g) => (
            <GroupOptions key={g.title} group={g} />
          ))}
        </div>
      ))}
      {kind === 'look' && (
        <div className="theme-layers">
          <PaneLayerStrip group={PANE_PALETTE} />
          <PaneLayerStrip group={PANE_WORLD} />
        </div>
      )}
      <div className="theme-footer">
        <div className="theme-footer-left">
          <Button
            variant="bare"
            className="theme-demo-btn"
            data-active={broadcastMode}
            aria-pressed={broadcastMode}
            onClick={toggleBroadcastMode}
            title="Hide emails, IPs, API keys, billing, and pairing codes on screen (⌘⇧B)"
          >
            <Shield size={12} />
            Streamer mode{broadcastMode ? ': On' : ''}
          </Button>
          <div className="theme-tactile-wrap">
            <Button
              variant="bare"
              className="theme-demo-btn"
              data-active={tactilePrefs.enabled}
              aria-pressed={tactilePrefs.enabled}
              onClick={toggleTactileMode}
              title="Tactile Mode - point, tap 1-3 or hold to charge 100x, zero typing (⌘⇧M)"
            >
              <Crosshair size={12} />
              Tactile Mode{tactilePrefs.enabled ? ': On' : ''}
            </Button>
            {tactilePrefs.enabled && (
              <div className="theme-tactile-popover" role="group" aria-label="Tactile Mode settings">
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  data-active={tactilePrefs.crosshair}
                  aria-pressed={tactilePrefs.crosshair}
                  onClick={toggleTactileCrosshair}
                  title="Show XY crosshair lines over the active pane"
                >
                  <Crosshair size={12} />
                  Crosshair
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  data-active={tactilePrefs.sound}
                  aria-pressed={tactilePrefs.sound}
                  onClick={toggleTactileSound}
                  title="Toggle Tactile Mode click sound"
                >
                  {tactilePrefs.sound ? <Volume2 size={12} /> : <VolumeX size={12} />}
                  Sound
                </Button>
                {tactilePrefs.sound && (
                  <Button
                    variant="bare"
                    className="theme-demo-btn"
                    onClick={cycleTactileChargeSound}
                    title="Cycle Tactile Mode charge instrument (Kalimba, Music Box, Harp, Marimba, Celesta, Cyber Koto)"
                  >
                    Tone: {TACTILE_CHARGE_SOUNDS.find((s) => s.id === tactilePrefs.chargeSound)?.label ?? 'Kalimba'}
                  </Button>
                )}
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  data-active={tactilePrefs.emojis}
                  aria-pressed={tactilePrefs.emojis}
                  onClick={toggleTactileEmojis}
                  title="Show prefix emojis on Tactile Mode options"
                >
                  Emojis
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  data-active={tactilePrefs.numbers}
                  aria-pressed={tactilePrefs.numbers}
                  onClick={toggleTactileNumbers}
                  title="Show 1-4 keycap badges on Tactile Mode options"
                >
                  Numbers
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  data-active={tactilePrefs.fx}
                  aria-pressed={tactilePrefs.fx}
                  onClick={toggleTactileFx}
                  title="Projectile laser bolt and explosion particles on fire"
                >
                  FX
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  onClick={cycleTactileLayout}
                  title="Cycle Tactile Mode bar layout: Auto (stacks in narrow panes), Stack, or Row"
                >
                  Layout: {tactilePrefs.layout === 'auto' ? 'Auto' : tactilePrefs.layout === 'stack' ? 'Stack' : 'Row'}
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  onClick={() => stepTactileSize(-0.15)}
                  title="Decrease Tactile Mode bar size"
                  aria-label="Decrease Tactile Mode bar size"
                >
                  −
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  onClick={cycleTactileSize}
                  title="Cycle Tactile Mode bar size (100%-220%)"
                >
                  Size: {Math.round(tactilePrefs.size * 100)}%
                </Button>
                <Button
                  variant="bare"
                  className="theme-demo-btn"
                  onClick={() => stepTactileSize(0.15)}
                  title="Increase Tactile Mode bar size"
                  aria-label="Increase Tactile Mode bar size"
                >
                  +
                </Button>
              </div>
            )}
          </div>
        </div>
        <Button
          variant="bare"
          className="theme-reset"
          disabled={!isChanged}
          style={isChanged ? undefined : { visibility: 'hidden' }}
          onClick={() => resetAll(kind)}
          title="Put every look back to the original"
        >
          <RotateCcw size={12} />
          Reset to original
        </Button>
      </div>
    </div>
  )
}

const TITLES: Record<Kind, string> = { app: 'App look', terminal: 'Terminal look', look: 'App and terminal colours' }

export function ThemePicker({ kind, className, children }: { kind: Kind; className?: string; children: ReactNode }): JSX.Element {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  const openTimer = useRef<number | undefined>(undefined)
  const menuWidth = Math.max(MENU_WIDTH, COLUMNS[kind].length * 186)

  const open = (): void => {
    window.clearTimeout(closeTimer.current)
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    const left = Math.max(8, Math.min(r.right - menuWidth, window.innerWidth - menuWidth - 8))
    const below = window.innerHeight - r.bottom > r.top
    setPos(below ? { left, top: r.bottom + 6 } : { left, bottom: window.innerHeight - r.top + 6 })
  }
  const openSoon = (): void => {
    window.clearTimeout(openTimer.current)
    if (pos) return open()
    openTimer.current = window.setTimeout(open, OPEN_DELAY_MS)
  }
  const closeSoon = (): void => {
    window.clearTimeout(openTimer.current)
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      const active = document.activeElement
      if (active instanceof HTMLInputElement && menuRef.current?.contains(active)) return
      revertPreviews(kind)
      setPos(null)
    }, CLOSE_DELAY_MS)
  }

  useEffect(
    () => () => {
      window.clearTimeout(closeTimer.current)
      window.clearTimeout(openTimer.current)
    },
    []
  )

  return (
    <>
      <Button
        ref={triggerRef}
        variant="bare"
        className={`theme-picker-trigger ${className ?? ''}`}
        onMouseEnter={openSoon}
        onMouseLeave={closeSoon}
        onClick={() => {
          window.clearTimeout(openTimer.current)
          if (pos) {
            revertPreviews(kind)
            setPos(null)
          } else open()
        }}
        title={TITLES[kind]}
        aria-label={TITLES[kind]}
        aria-expanded={pos !== null}
      >
        {children}
      </Button>
      {pos &&
        createPortal(
          <div
            ref={menuRef}
            className="theme-picker-menu"
            style={{ ...pos, width: menuWidth }}
            onMouseEnter={open}
            onMouseLeave={closeSoon}
          >
            <ThemeOptions kind={kind} />
          </div>,
          document.body
        )}
    </>
  )
}
