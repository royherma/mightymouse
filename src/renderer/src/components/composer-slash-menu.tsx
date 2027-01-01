import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { JSX, KeyboardEvent, RefObject } from 'react'
import { X } from 'lucide-react'
import type { SkillInfo } from '../../../shared/types'
import type { PlanBackend } from '../../../shared/plan-logins'
import { CONFIG } from '../../../shared/config'
import { Button } from './Button'
import { Modal } from './Modal'
import { McpConnectionsList } from './mcp-connections'
import { PlanLogins } from './settings/PlanLogins'
import './KeysPanel.css'
import './composer-slash-menu.css'

const L = CONFIG.UI_LABELS
const MAX_ITEMS = 40

type Popup = 'usage' | 'mcp' | 'skills'
type Command = { name: string; description: string; popup?: Popup; midSession?: boolean }

const APP_COMMANDS: Command[] = [
  { name: 'usage', description: L.SLASH_USAGE, popup: 'usage' },
  { name: 'mcp', description: L.SLASH_MCP, popup: 'mcp' },
  { name: 'skills', description: L.SLASH_SKILLS, popup: 'skills' }
]

const HARNESS_COMMANDS: Record<string, Command[]> = {
  claude: [
    { name: 'btw', description: L.SLASH_BTW, midSession: true },
    { name: 'compact', description: L.SLASH_COMPACT, midSession: true },
    { name: 'clear', description: L.SLASH_CLEAR, midSession: true },
    { name: 'init', description: L.SLASH_INIT },
    { name: 'review', description: L.SLASH_REVIEW }
  ],
  codex: [
    { name: 'compact', description: L.SLASH_COMPACT, midSession: true },
    { name: 'clear', description: L.SLASH_CLEAR, midSession: true },
    { name: 'new', description: L.SLASH_NEW, midSession: true },
    { name: 'review', description: L.SLASH_REVIEW },
    { name: 'plan', description: L.SLASH_PLAN }
  ],
  antigravity: [
    { name: 'compact', description: L.SLASH_COMPACT, midSession: true },
    { name: 'plan', description: L.SLASH_PLAN },
    { name: 'goal', description: L.SLASH_GOAL },
    { name: 'grill-me', description: L.SLASH_GRILL_ME },
    { name: 'learn', description: L.SLASH_LEARN },
    { name: 'boost', description: L.SLASH_BOOST }
  ],
  opencode: [
    { name: 'compact', description: L.SLASH_COMPACT, midSession: true },
    { name: 'clear', description: L.SLASH_CLEAR, midSession: true }
  ],
  cursor: [
    { name: 'compact', description: L.SLASH_COMPACT, midSession: true },
    { name: 'clear', description: L.SLASH_CLEAR, midSession: true }
  ],
  grok: [
    { name: 'compact', description: L.SLASH_COMPACT, midSession: true },
    { name: 'clear', description: L.SLASH_CLEAR, midSession: true },
    { name: 'plan', description: L.SLASH_PLAN },
    { name: 'review', description: L.SLASH_REVIEW }
  ]
}

function usageProvider(harness: string | undefined): PlanBackend | 'antigravity' | 'grok' | undefined {
  const h = harness?.toLowerCase()
  if (h === 'claude' || h === 'codex' || h === 'antigravity' || h === 'grok') return h
  return undefined
}

function rank(list: Command[], query: string): Command[] {
  const q = query.toLowerCase()
  const hits = list.filter((c) => c.name.toLowerCase().includes(q))
  const starts = (c: Command): number => (c.name.toLowerCase().startsWith(q) ? 0 : 1)
  return hits.sort((a, b) => starts(a) - starts(b)).slice(0, MAX_ITEMS)
}

const MIRRORED = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderLeftWidth'
] as const

// Drawn over the textarea, not behind it: a positioned sibling always paints above in-flow content.
function CommandHighlight(props: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  draft: string
  command: string
}): JSX.Element {
  const { inputRef, draft, command } = props
  const [box, setBox] = useState<React.CSSProperties>({ display: 'none' })
  const [scrollTop, setScrollTop] = useState(0)
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    const place = (): void => {
      const cs = getComputedStyle(el)
      const style: React.CSSProperties = {
        top: el.offsetTop,
        left: el.offsetLeft,
        width: el.clientWidth,
        height: el.clientHeight
      }
      for (const k of MIRRORED) (style as Record<string, string>)[k] = cs[k]
      setBox(style)
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    const scrolled = (): void => setScrollTop(el.scrollTop)
    el.addEventListener('scroll', scrolled)
    return () => {
      watch.disconnect()
      el.removeEventListener('scroll', scrolled)
    }
  }, [inputRef, draft])
  return (
    <div className="slash-highlight" style={box} aria-hidden>
      <div style={{ transform: `translateY(${-scrollTop}px)` }}>
        <mark>{command}</mark>
        {draft.slice(command.length)}
      </div>
    </div>
  )
}

function useSkills(harness: string | undefined, cwd: string | undefined): SkillInfo[] {
  const [skills, setSkills] = useState<SkillInfo[]>([])
  useEffect(() => {
    let cancelled = false
    void window.api
      .skillsList({ harness, cwd })
      .then((list) => {
        if (!cancelled) setSkills(list)
      })
      .catch(() => {
        if (!cancelled) setSkills([])
      })
    return () => {
      cancelled = true
    }
  }, [harness, cwd])
  return skills
}

function SlashDialog(props: {
  title: string
  className?: string
  onClose: () => void
  children: React.ReactNode
}): JSX.Element {
  const { onClose } = props
  const cls = props.className
    ? `keys-sheet slash-dialog ${props.className}`
    : 'keys-sheet slash-dialog'
  return (
    <Modal
      label={props.title}
      onClose={onClose}
      backdropClassName="keys-sheet-backdrop"
      className={cls}
    >
      <div className="slash-dialog-head">
        <div className="keys-sheet-title">{props.title}</div>
        <Button
          variant="icon"
          className="slash-dialog-close"
          aria-label={L.SLASH_CLOSE}
          title={L.SLASH_CLOSE}
          onClick={onClose}
        >
          <X size={14} />
        </Button>
      </div>
      <div className="slash-dialog-body">{props.children}</div>
    </Modal>
  )
}

function SkillsBrowser(props: {
  skills: SkillInfo[]
  onPick: (name: string) => void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const shown = rank(props.skills, query)
  return (
    <>
      <input
        className="slash-search"
        autoFocus
        placeholder={L.SLASH_SKILLS_SEARCH}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && shown[0] && props.onPick(shown[0].name)}
      />
      {props.skills.length === 0 && <p className="slash-empty">{L.SLASH_SKILLS_NONE}</p>}
      <ul className="slash-list">
        {shown.map((s) => (
          <li key={s.name}>
            <Button variant="bare" className="slash-item" onClick={() => props.onPick(s.name)}>
              <span className="slash-name">/{s.name}</span>
              {s.description && <span className="slash-desc">{s.description}</span>}
            </Button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function useSlashMenu(props: {
  draft: string
  setDraft: (text: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  cwd?: string
  harness?: string
  newSession?: boolean
}): {
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean
  intercept: (text: string) => boolean
  menu: JSX.Element | null
  popup: JSX.Element | null
  highlight: JSX.Element | null
  openMcp: () => void
} {
  const { draft, setDraft, inputRef, cwd, harness, newSession } = props
  const [popup, setPopup] = useState<Popup | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const query = /^\/([^\s/]*)$/.exec(draft)?.[1]
  const open = query !== undefined && dismissed !== draft
  const skills = useSkills(harness, cwd)

  const builtin = useMemo(() => {
    const app = APP_COMMANDS.filter((c) => c.popup !== 'mcp' || cwd)
    const h = harness?.toLowerCase() ?? ''
    const native = (HARNESS_COMMANDS[h] ?? []).filter((c) => !(newSession && c.midSession))
    return [...app, ...native]
  }, [harness, cwd, newSession])

  const matches = useMemo(() => {
    if (query === undefined) return []
    const seen = new Set(builtin.map((c) => c.name.toLowerCase()))
    const skillCommands = skills
      .filter((s) => !seen.has(s.name.toLowerCase()))
      .map((s) => ({ name: s.name, description: s.description }))
    return rank([...builtin, ...skillCommands], query)
  }, [query, builtin, skills])

  const typed = /^\/([^\s/]+)(?=\s|$)/.exec(draft)?.[1]
  const known =
    typed !== undefined &&
    (builtin.some((c) => !c.popup && c.name === typed) || skills.some((s) => s.name === typed))
  const highlight = known ? (
    <CommandHighlight inputRef={inputRef} draft={draft} command={`/${typed}`} />
  ) : null

  useEffect(() => setSel(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const focusEnd = (text: string): void => {
    setDraft(text)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(text.length, text.length)
    })
  }

  const pick = (c: Command): void => {
    if (c.popup) {
      setDraft('')
      setPopup(c.popup)
      return
    }
    focusEnd(`/${c.name} `)
  }

  const intercept = (text: string): boolean => {
    const exact = /^\/([^\s/]+)\s*$/.exec(text)?.[1]?.toLowerCase()
    const appCmd = exact
      ? APP_COMMANDS.find((c) => c.popup && c.name === exact && (c.popup !== 'mcp' || cwd))
      : undefined
    if (!appCmd) return false
    pick(appCmd)
    return true
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (e.key === 'Enter' && !e.shiftKey && intercept(draft)) {
      e.preventDefault()
      return true
    }
    if (!open || matches.length === 0) return false
    const current = matches[sel]
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSel((i) => (i + step + matches.length) % matches.length)
    } else if (e.key === 'Escape') {
      setDismissed(draft)
    } else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      if (e.key === 'Enter' && !current.popup && current.name === query) return false
      pick(current)
    } else {
      return false
    }
    e.preventDefault()
    return true
  }

  const menu = open ? (
    <div className="slash-menu" role="listbox">
      {matches.length === 0 ? (
        <p className="slash-empty">{L.SLASH_EMPTY}</p>
      ) : (
        <ul className="slash-list" ref={listRef}>
          {matches.map((c, i) => (
            <li key={c.name}>
              <Button
                variant="bare"
                className="slash-item"
                data-active={i === sel || undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(c)
                }}
                onMouseEnter={() => setSel(i)}
              >
                <span className="slash-name">/{c.name}</span>
                {c.description && <span className="slash-desc">{c.description}</span>}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null

  const close = (): void => {
    setPopup(null)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const dialog =
    popup === 'usage' ? (
      <SlashDialog title={L.SLASH_USAGE_TITLE} className="slash-dialog-wide" onClose={close}>
        <PlanLogins prioritize={usageProvider(harness)} />
      </SlashDialog>
    ) : popup === 'mcp' && cwd ? (
      <SlashDialog title={L.MCP_TITLE} onClose={close}>
        <McpConnectionsList cwd={cwd} />
      </SlashDialog>
    ) : popup === 'skills' ? (
      <SlashDialog title={L.SLASH_SKILLS_TITLE} onClose={close}>
        <SkillsBrowser
          skills={skills}
          onPick={(name) => {
            setPopup(null)
            focusEnd(`/${name} `)
          }}
        />
      </SlashDialog>
    ) : null

  return { onKeyDown, intercept, menu, popup: dialog, highlight, openMcp: () => setPopup('mcp') }
}
