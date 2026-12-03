import { JSX, ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { Button } from './Button'
import { APP_THEMES } from '../../../shared/config/theme-tokens'
import {
  APP_FONTS,
  TERMINAL_FONTS,
  TERMINAL_THEMES,
  appFontPref,
  appThemePref,
  subscribeTheme,
  terminalFontPref,
  terminalThemePref
} from '../theme'
import './ThemePicker.css'

const CLOSE_DELAY_MS = 220
const MENU_WIDTH = 404

type Kind = 'app' | 'terminal'
type Option = { id: string; label: string; swatch?: string[]; font?: string }
type Pref = { get: () => string; preview: (id: never) => void; set: (id: never) => void }
type Group = { title: string; options: Option[]; pref: Pref }

const swatches = (t: Record<string, { label: string; swatch: string[] }>): Option[] =>
  Object.entries(t).map(([id, v]) => ({ id, label: v.label, swatch: v.swatch }))
const fonts = (t: Record<string, { label: string; stack: string }>): Option[] =>
  Object.entries(t).map(([id, v]) => ({ id, label: v.label, font: v.stack }))

const GROUPS: Record<Kind, Group[]> = {
  app: [
    { title: 'Theme', options: swatches(APP_THEMES), pref: appThemePref },
    { title: 'Font', options: fonts(APP_FONTS), pref: appFontPref }
  ],
  terminal: [
    { title: 'Colours', options: swatches(TERMINAL_THEMES), pref: terminalThemePref },
    { title: 'Font', options: fonts(TERMINAL_FONTS), pref: terminalFontPref }
  ]
}

const preview = (g: Group, id: string): void => (g.pref.preview as (id: string) => void)(id)
const commit = (g: Group, id: string): void => (g.pref.set as (id: string) => void)(id)
const revertPreviews = (kind: Kind): void => GROUPS[kind].forEach((g) => preview(g, g.pref.get()))

const TITLES: Record<Kind, string> = { app: 'App look', terminal: 'Terminal look' }

export function ThemeSwatch({ swatch }: { swatch: string[] }): JSX.Element {
  const [bg, fg, accent] = swatch
  return (
    <span className="theme-swatch" style={{ background: bg }}>
      <span style={{ background: fg }} />
      <span style={{ background: accent }} />
    </span>
  )
}

function GroupOptions({ group }: { group: Group }): JSX.Element {
  const current = useSyncExternalStore(subscribeTheme, group.pref.get)
  return (
    <div className="theme-options" role="radiogroup" aria-label={group.title} onMouseLeave={() => preview(group, group.pref.get())}>
      <div className="theme-picker-title">{group.title}</div>
      {group.options.map((o) => (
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
    </div>
  )
}

export function ThemeOptions({ kind }: { kind: Kind }): JSX.Element {
  return (
    <div className="theme-groups">
      {GROUPS[kind].map((g) => (
        <GroupOptions key={g.title} group={g} />
      ))}
    </div>
  )
}

export function ThemePicker({ kind, className, children }: { kind: Kind; className?: string; children: ReactNode }): JSX.Element {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)

  const open = (): void => {
    window.clearTimeout(closeTimer.current)
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    const left = Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    const below = window.innerHeight - r.bottom > r.top
    setPos(below ? { left, top: r.bottom + 6 } : { left, bottom: window.innerHeight - r.top + 6 })
  }
  const closeSoon = (): void => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      revertPreviews(kind)
      setPos(null)
    }, CLOSE_DELAY_MS)
  }

  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  return (
    <>
      <Button
        ref={triggerRef}
        variant="bare"
        className={`theme-picker-trigger ${className ?? ''}`}
        onMouseEnter={open}
        onMouseLeave={closeSoon}
        onClick={() => (pos ? setPos(null) : open())}
        title={TITLES[kind]}
        aria-label={TITLES[kind]}
        aria-expanded={pos !== null}
      >
        {children}
      </Button>
      {pos &&
        createPortal(
          <div
            className="theme-picker-menu"
            style={{ ...pos, width: MENU_WIDTH }}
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
