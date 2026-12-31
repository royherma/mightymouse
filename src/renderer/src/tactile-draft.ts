import type { AgentRelaySessionInfo } from '../../shared/types'
import type { TactileSuggestion } from '../../shared/tactile-suggest'

export const DRAFT_OPTION_ID = 'user-draft'

export type TactileDraftSource = 'terminal' | 'composer'

export interface TactileDraft {
  text: string
  source: TactileDraftSource
  clear?: () => void
  send?: (fullText: string) => Promise<boolean> | boolean
}

export interface TactileSteerLike {
  label?: string
  suffix: string
}

const DRAFT_LABEL_MAX = 42
const COMPOSER_RULE_RE = /^\s*[─━═-]{8,}\s*$/
const COMPOSER_TOP_RE = /[─━═]{8,}/
const SHELL_PROMPT_RE = /^\s{0,2}!/
const PROMPT_LINE_RE = /^(\s{0,2}[>❯›])(.*)$/
const PICKER_OPTION_RE = /^\s*\d+\.\s/
const PICKER_FOOTER_RE =
  /\b(?:enter (?:to )?(?:confirm|select|submit)|esc (?:to )?(?:back|skip|dismiss)|tab to amend|space to select|↑↓ select)\b/i
const STATUS_FOOTER_RE =
  /^\s*(?:●|○|⏵|▸|esc to cancel|auto\b|bypass permissions|shift\+tab|ctrl\+|tip:|loading\.{0,3}|[a-z0-9._-]+\s+·\s+)/i
// eslint-disable-next-line no-control-regex
const ANSI_TOKEN_RE = /\x1b\[([\d;:]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]/g

interface AnsiStyle {
  dim: boolean
  muted: boolean
}

function updateAnsiStyle(style: AnsiStyle, params: number[]): AnsiStyle {
  let { dim, muted } = style
  for (let i = 0; i < params.length; i++) {
    const p = params[i]
    if (p === 0) {
      dim = false
      muted = false
    } else if (p === 2) {
      dim = true
    } else if (p === 22) {
      dim = false
    } else if (p === 90) {
      muted = true
    } else if ((p >= 30 && p <= 37) || (p >= 91 && p <= 97) || p === 39) {
      muted = false
    } else if (p === 38) {
      if (params[i + 1] === 5) {
        const n = params[i + 2] ?? 0
        muted = n === 8 || (n >= 238 && n <= 250)
        i += 2
      } else if (params[i + 1] === 2) {
        const r = params[i + 2] ?? 0
        const g = params[i + 3] ?? 0
        const b = params[i + 4] ?? 0
        muted = Math.abs(r - g) <= 12 && Math.abs(g - b) <= 12 && r >= 70 && r <= 155
        i += 4
      }
    }
  }
  return { dim, muted }
}

function isPlaceholderPromptLine(ansiLine: string): boolean {
  let style: AnsiStyle = { dim: false, muted: false }
  let seenPrompt = false
  let last = 0
  for (const m of ansiLine.matchAll(ANSI_TOKEN_RE)) {
    const chunk = ansiLine.slice(last, m.index)
    if (chunk) {
      let body = chunk
      if (!seenPrompt) {
        const pm = body.match(/^\s{0,2}[>❯›](.*)$/)
        if (pm) {
          seenPrompt = true
          body = pm[1]
        }
      }
      if (seenPrompt && /\S/.test(body)) {
        return style.dim || style.muted
      }
    }
    if (m[2] === 'm') {
      const params = m[1] === '' ? [0] : m[1].split(/[;:]/).map((n) => Number(n) || 0)
      style = updateAnsiStyle(style, params)
    }
    last = m.index + m[0].length
  }
  const tail = ansiLine.slice(last)
  if (tail) {
    let body = tail
    if (!seenPrompt) {
      const pm = body.match(/^\s{0,2}[>❯›](.*)$/)
      if (pm) {
        seenPrompt = true
        body = pm[1]
      }
    }
    if (seenPrompt && /\S/.test(body)) {
      return style.dim || style.muted
    }
  }
  return false
}

export function extractTerminalDraft(ansiScreenText: string): string | null {
  if (!ansiScreenText) return null
  const ansiLines = ansiScreenText.split('\n')
  const plain = ansiLines.map((l) => l.replace(ANSI_TOKEN_RE, ''))
  let lastNonEmpty = plain.length - 1
  while (lastNonEmpty >= 0 && !plain[lastNonEmpty].trim()) lastNonEmpty--
  if (lastNonEmpty < 0) return null

  let promptIdx = -1
  let contentEnd = -1

  const ruleSearchFrom = Math.max(0, lastNonEmpty - 18)
  for (let r = lastNonEmpty; r >= ruleSearchFrom; r--) {
    if (!COMPOSER_RULE_RE.test(plain[r])) continue
    const scanFrom = Math.max(0, r - 14)
    let top = r - 1
    while (top >= scanFrom && !COMPOSER_TOP_RE.test(plain[top])) top--
    if (top < scanFrom) continue
    let first = top + 1
    while (first < r && !plain[first].trim()) first++
    if (first === r) continue
    if (SHELL_PROMPT_RE.test(plain[first])) return null
    if (PROMPT_LINE_RE.test(plain[first])) {
      promptIdx = first
      contentEnd = r - 1
      break
    }
  }

  if (promptIdx === -1) {
    const scanFrom = Math.max(0, lastNonEmpty - 10)
    for (let i = lastNonEmpty; i >= scanFrom; i--) {
      if (!PROMPT_LINE_RE.test(plain[i])) continue
      let end = i
      let hasNonChromeAfterGap = false
      let hitGapOrFooter = false
      for (let j = i + 1; j <= lastNonEmpty; j++) {
        const t = plain[j].trim()
        if (!t) {
          hitGapOrFooter = true
          continue
        }
        if (COMPOSER_RULE_RE.test(plain[j]) || STATUS_FOOTER_RE.test(plain[j]) || PICKER_FOOTER_RE.test(plain[j])) {
          hitGapOrFooter = true
          continue
        }
        if (!hitGapOrFooter && !PROMPT_LINE_RE.test(plain[j])) {
          end = j
          continue
        }
        if (j < lastNonEmpty - 2) {
          hasNonChromeAfterGap = true
          break
        }
      }
      if (!hasNonChromeAfterGap) {
        promptIdx = i
        contentEnd = end
        break
      }
    }
  }

  if (promptIdx === -1 || contentEnd < promptIdx) return null

  for (let j = promptIdx + 1; j <= lastNonEmpty; j++) {
    if (PICKER_FOOTER_RE.test(plain[j])) return null
    if (j > contentEnd && PICKER_OPTION_RE.test(plain[j].match(PROMPT_LINE_RE)?.[2] ?? '')) return null
  }

  const firstMatch = plain[promptIdx].match(PROMPT_LINE_RE)
  if (!firstMatch) return null
  const firstRaw = firstMatch[2]
  if (PICKER_OPTION_RE.test(firstRaw)) return null
  if (isPlaceholderPromptLine(ansiLines[promptIdx])) return null

  const parts: string[] = [firstRaw]
  for (let i = promptIdx + 1; i <= contentEnd; i++) {
    if (COMPOSER_RULE_RE.test(plain[i])) break
    parts.push(plain[i])
  }

  const joined = parts.join('\n').replace(/^\s+/, '')
  const trimmed = joined.trim()
  return trimmed || null
}

export const BETTER_STEER_SUFFIX = 'Make it cleaner, tighter, and verify live end-to-end.'

export function customBetterWords(steer?: TactileSteerLike): string {
  const words = steer?.suffix.trim() ?? ''
  return words === BETTER_STEER_SUFFIX ? '' : words
}

function joinSentences(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .map((part, i, all) => (i < all.length - 1 && !/[.!?]$/.test(part) ? `${part}.` : part))
    .join(' ')
}

export function buildChargeSuffix(
  level: 0 | 1 | 2 | 3,
  steer?: TactileSteerLike
): { suffix: string; tag: string } {
  const tag = level === 3 ? '1000x' : level === 2 ? '100x' : level === 1 ? '10x' : ''
  const steerLabel = steer?.label?.trim()
  const steerText = steer?.suffix.trim() ?? ''
  const normLabel = steerLabel?.toLowerCase()

  if (level === 0) {
    return { suffix: steerText, tag: '' }
  }

  if (steerLabel && normLabel !== 'better') {
    const phrase = `Make it ${tag} ${normLabel === 'ambitious' ? 'more ambitious' : normLabel}`
    const tails: Record<string, [string, string, string]> = {
      faster: [
        '',
        'Cut all fluff and ship the tightest working cut immediately.',
        'Ruthlessly cut everything non-essential and ship the leanest working cut right now.'
      ],
      ambitious: [
        '',
        'Build something genuinely remarkable and finessed.',
        'Leave zero rough edges, verify live end-to-end, and ship at absolute peak craft.'
      ]
    }
    const tail = tails[normLabel ?? '']?.[level - 1] ?? ''
    return { suffix: joinSentences(steerText ? `${phrase} - ${steerText}` : `${phrase}.`, tail), tag }
  }

  if (steerText && normLabel !== 'better') {
    return { suffix: `${tag} - ${steerText}`, tag }
  }

  const suffix =
    level === 3
      ? 'Make it 1000x better - rethink from first principles, leave zero rough edges, fix everything you uncover, verify live end-to-end, and ship at absolute peak craft.'
      : level === 2
        ? 'Make it 100x better - push way past the obvious, think from first principles, and build something genuinely remarkable and finessed.'
        : 'Make it 10x better - be thorough, elevate the craft, and verify end-to-end.'
  return { suffix: joinSentences(suffix, customBetterWords(steer)), tag }
}

export function buildDraftOption(draft: TactileDraft): TactileSuggestion {
  const oneLine = draft.text.replace(/\s+/g, ' ').trim()
  const label =
    oneLine.length <= DRAFT_LABEL_MAX
      ? oneLine
      : `${oneLine.slice(0, DRAFT_LABEL_MAX - 1).trimEnd()}…`
  return {
    id: DRAFT_OPTION_ID,
    label,
    emoji: '✍️',
    sendText: draft.text,
    chargeable: true
  }
}

export function sessionDraftRef(session: AgentRelaySessionInfo): string {
  return session.sessionId ?? (session.origin?.ptyId || session.origin?.tmuxPane || session.label)
}

interface DraftStore {
  map: Map<string, TactileDraft>
  listeners: Set<() => void>
  version: number
}

const DRAFT_STORE_KEY = '__mmTactileDraftStore_v1'

function getDraftStore(): DraftStore {
  const g = globalThis as Record<string, unknown>
  const existing = g[DRAFT_STORE_KEY] as DraftStore | undefined
  if (existing) return existing
  const created: DraftStore = { map: new Map(), listeners: new Set(), version: 0 }
  g[DRAFT_STORE_KEY] = created
  return created
}

const draftStore = getDraftStore()
const notifyDrafts = (): void => {
  draftStore.version += 1
  draftStore.listeners.forEach((fn) => fn())
}

export function subscribeTactileDrafts(fn: () => void): () => void {
  draftStore.listeners.add(fn)
  return () => draftStore.listeners.delete(fn)
}

export function getTactileDraftsVersion(): number {
  return draftStore.version
}

export function setTactileDraft(ref: string, draft: TactileDraft | null): void {
  if (!ref) return
  const prev = draftStore.map.get(ref)
  if (!draft || !draft.text.trim()) {
    if (!prev) return
    draftStore.map.delete(ref)
    notifyDrafts()
    return
  }
  if (
    prev &&
    prev.text === draft.text &&
    prev.source === draft.source &&
    prev.clear === draft.clear &&
    prev.send === draft.send
  ) {
    return
  }
  draftStore.map.set(ref, draft)
  notifyDrafts()
}

export function clearTactileDraft(ref: string): void {
  setTactileDraft(ref, null)
}

export function getTactileDraft(session: AgentRelaySessionInfo | null | undefined): TactileDraft | null {
  if (!session) return null
  return draftStore.map.get(sessionDraftRef(session)) ?? null
}
