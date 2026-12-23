import type { AgentTranscriptTurn } from '../../../shared/types'

export type HighlightTone = 'green' | 'blue' | 'amber' | 'red' | 'purple'

export type LineHighlight = {
  tone: HighlightTone
  kind: 'callout' | 'diff' | 'status' | 'topic' | 'user'
  edge?: 'top' | 'bottom' | 'solo'
}

export type InlineHighlight = {
  start: number
  end: number
  tone: HighlightTone
  kind: 'pill' | 'mark' | 'metric' | 'topic'
  display?: string
}

export type ThreadSignal = {
  tone: HighlightTone
  text: string
  at: number
}

const CALLOUT_TONES: Record<string, HighlightTone> = {
  tip: 'green',
  recommendation: 'green',
  ready: 'green',
  done: 'green',
  pass: 'green',
  ok: 'green',
  green: 'green',
  note: 'blue',
  info: 'blue',
  assumed: 'blue',
  blue: 'blue',
  important: 'purple',
  decision: 'purple',
  purple: 'purple',
  warning: 'amber',
  warn: 'amber',
  action: 'amber',
  wip: 'amber',
  todo: 'amber',
  need: 'amber',
  amber: 'amber',
  caution: 'red',
  risk: 'red',
  error: 'red',
  err: 'red',
  fail: 'red',
  blocked: 'red',
  red: 'red'
}

const EMOJI_TONES: Record<string, HighlightTone> = {
  '✅': 'green',
  '🚀': 'green',
  '💡': 'green',
  '🟢': 'green',
  '🎯': 'purple',
  '🧠': 'purple',
  '📌': 'purple',
  '🟣': 'purple',
  '⚠️': 'amber',
  '⚠': 'amber',
  '❓': 'amber',
  '👉': 'amber',
  '🟡': 'amber',
  '⏳': 'amber',
  '🛑': 'red',
  '🚨': 'red',
  '❌': 'red',
  '🔥': 'red',
  '🔴': 'red',
  ℹ️: 'blue',
  ℹ: 'blue',
  '📝': 'blue',
  '🔍': 'blue',
  '🔵': 'blue'
}

const EMOJI_PREFIX =
  /^\s*(?:[-•*]\s+)?(✅|🚀|💡|🟢|🎯|🧠|📌|🟣|⚠️|⚠|❓|👉|🟡|⏳|🛑|🚨|❌|🔥|🔴|ℹ️|ℹ|📝|🔍|🔵)\s+\S/u
const BAR_CALLOUT_HEADER =
  /^\s*[│┃|]\s*(?:\[!([A-Za-z]+)\]|(Tip|Note|Info|Important|Decision|Warning|Warn|Action|Caution|Risk|Error|Recommendation)\b(?:\s*[:·\u2014-]|\s*$))/i
const BAR_CONTINUATION = /^\s*[│┃|]/
const BRACKET_LINE_PREFIX = /^\s*\[(?:(green|blue|amber|red|purple):[^\]\n]{1,40}|([A-Z]{2,14}))\]/i
const WAITING_PREFIX = /^\s*(?:WAITING ON YOU\b|NEED:\s)/
const ERROR_LINE = /^\s*(?:Error:|ERROR:|FAIL\s|✗\s|✖\s|BLOCKED:)/
const WARN_LINE = /^\s*(?:Warning:|WARN:)/
const PROSE_LABEL =
  /^\s*(?:[-•*]\s+)?(?:#{1,4}\s+)?\*{0,2}(Recommendation|My recommendation|Recommended|TL;DR|Bottom line|Verdict|Shipped|Deployed|Fixed|Done|Result|Decision|Key takeaway|Takeaway|Root cause|Important|Next step|Next steps|Action needed|Waiting on|Heads-up|Heads up|Caveat|Trade-?off|Open question|Blocker|Blocked|Risk|Breaking|Critical|Bug|Failed|Failure|Summary|Context|Note)\*{0,2}\s*:/i
const SECTION_GUARDRAIL =
  /^\s*(?:#{1,4}\s+)?\*{0,2}[^\n]{0,60}\b(?:Guardrails?|Safety|Rules?|Constraints?|Must-nots?|Don'ts?)\b[^\n]{0,40}:\*{0,2}\s*$/i
const SECTION_PLAN =
  /^\s*(?:#{1,4}\s+)?\*{0,2}[^\n]{0,50}\b(?:Shortlist|Roadmap|Action Plan|Key Takeaways?|Priority)\b[^\n]{0,40}\*{0,2}\s*$/i
const COMPLETED_ACTION =
  /^\s*(?:Opened|Shipped|Deployed|Published|Merged|Saved|Sent|Created)\s+(?:the\s+)?[^\n]{4,110}:?\s*$/
const OFFER_ASK =
  /^\s*(?:[-•*]\s+)?\*{0,2}(?:If you want\b|When you're back\b|Let me know if\b|Say the word\b)[^\n]{6,180}$/i
const QUESTION_ASK =
  /^\s*(?:[-•*]\s+)?\*{0,2}(?:Want me to|Should I|Do you want|Would you like|Ready to|Which (?:one|option|direction))\b[^\n]{4,160}\?\*{0,2}\s*$/i
const NUMBERED_TOPIC = /^\s*\d{1,2}\.\s+\S[^\n]{3,95}(?:\?|[^.,;:])$/
const DIFF_ANCHOR = /^\s*(?:diff --git\s|@@\s|---\s[ab/]|\+\+\+\s[ab/])/
const DIFF_ADD = /^\s*\+(?!\+\+)(?:\s|$)/
const DIFF_DEL = /^\s*-(?!--)(?:\s|$)/
const USER_PROMPT = /^\s{0,2}[>❯›]\s+(?!\[![A-Za-z]+\])\S/
const COMPOSER_RULE = /^\s*[─━═-]{8,}\s*$/
const AGENT_TURN_BREAK =
  /^\s*(?:[\u2800-\u28ff✳✶✻✽✢●○▸▾▶•⏺◆◇─━═┌┐└┘├┤│┃|>❯›]|Thought for\b|Ran\b)/
const ANY_PROMPT_LINE = /^\s{0,2}[>❯›](?:\s|$)/

const INLINE_TAG =
  /\[(green|blue|amber|red|purple):([^\]\n]{1,48})\]|\[([A-Z]{2,14})\]|\b(NEED|ASSUMED):|==(?:(green|blue|amber|red|purple):)?([^=\n]{1,80})==/gi
const INLINE_METRIC =
  /(?<![\w/.-])(?:\$\d[\d,]*(?:\.\d+)?[KkMmBb]?|\d+(?:\.\d+)?%|\d+(?:\.\d+)?[KkMmBb]\+?(?=\s|$|[),.;:])|\d+(?:\.\d+)?\/(?:day|wk|week|mo|month|yr|year|hr|min|sec|s)\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b)/g
const INLINE_QUOTED = /"([^"\n]{2,36})"/g
const INLINE_DOMAIN =
  /(?<![\w/@.-])(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev|app|co|gg|sh|localhost(?::\d+)?)(?=\b|\/|$)/gi
const INLINE_SHA =
  /(?<![\w/-])(?=[0-9a-f]{7,10}\b)(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,10}(?![\w/-])/g
const INLINE_IDENT = /(?<![\w/.-])[a-z][a-z0-9]*_[a-z0-9_]+(?![\w/.-])/g
const INLINE_NEG = /\b(?:0 plays|bounced|0 errors)\b/gi
const BULLET_LEAD_TOPIC = /^(\s*[•*-]\s+)([^:\u2013\u2014\n]{2,52})(?=\s*(?::|\s[\u2013\u2014-]\s))/

const PROSE_TONES: Record<string, HighlightTone> = {
  recommendation: 'green',
  'my recommendation': 'green',
  recommended: 'green',
  'tl;dr': 'green',
  'bottom line': 'green',
  verdict: 'green',
  shipped: 'green',
  deployed: 'green',
  fixed: 'green',
  done: 'green',
  result: 'green',
  decision: 'purple',
  'key takeaway': 'purple',
  takeaway: 'purple',
  'root cause': 'purple',
  important: 'purple',
  'next step': 'amber',
  'next steps': 'amber',
  'action needed': 'amber',
  'waiting on': 'amber',
  'heads-up': 'amber',
  'heads up': 'amber',
  caveat: 'amber',
  tradeoff: 'amber',
  'trade-off': 'amber',
  'open question': 'amber',
  blocker: 'red',
  blocked: 'red',
  risk: 'red',
  breaking: 'red',
  critical: 'red',
  bug: 'red',
  failed: 'red',
  failure: 'red',
  summary: 'blue',
  context: 'blue',
  note: 'blue'
}

function toneForKeyword(raw: string): HighlightTone | null {
  return CALLOUT_TONES[raw.toLowerCase()] ?? PROSE_TONES[raw.toLowerCase()] ?? null
}

function findComposerStart(plain: readonly string[]): number {
  let lastNonEmpty = plain.length - 1
  while (lastNonEmpty >= 0 && !plain[lastNonEmpty].trim()) lastNonEmpty--
  if (lastNonEmpty < 0) return plain.length

  const searchFrom = Math.max(0, lastNonEmpty - 10)
  for (let i = lastNonEmpty; i >= searchFrom; i--) {
    if (!ANY_PROMPT_LINE.test(plain[i])) continue
    let onlyChromeBelow = true
    for (let j = i + 1; j <= lastNonEmpty; j++) {
      const t = plain[j].trim()
      if (!t || COMPOSER_RULE.test(plain[j])) continue
      if (j >= lastNonEmpty - 2) continue
      onlyChromeBelow = false
      break
    }
    if (!onlyChromeBelow) continue
    for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
      if (COMPOSER_RULE.test(plain[j])) return j
    }
    return i
  }
  return plain.length
}

function markCalloutEdges(out: (LineHighlight | null)[]): void {
  for (let i = 0; i < out.length; i++) {
    const cur = out[i]
    if (!cur || (cur.kind !== 'callout' && cur.kind !== 'user')) continue
    const prev = out[i - 1]
    const next = out[i + 1]
    const samePrev = prev?.kind === cur.kind && prev.tone === cur.tone
    const sameNext = next?.kind === cur.kind && next.tone === cur.tone
    if (!samePrev && !sameNext) cur.edge = 'solo'
    else if (!samePrev) cur.edge = 'top'
    else if (!sameNext) cur.edge = 'bottom'
  }
}

export function classifyScreenLines(plain: readonly string[]): (LineHighlight | null)[] {
  const out: (LineHighlight | null)[] = new Array(plain.length).fill(null)
  const composerStart = findComposerStart(plain)
  let activeBarTone: HighlightTone | null = null

  const isDiffLine = (idx: number): boolean => {
    const s = plain[idx] ?? ''
    return DIFF_ANCHOR.test(s) || DIFF_ADD.test(s)
  }

  for (let i = 0; i < plain.length; i++) {
    const line = plain[i]

    if (i < composerStart && USER_PROMPT.test(line)) {
      activeBarTone = null
      out[i] = { tone: 'blue', kind: 'user' }
      while (
        i + 1 < composerStart &&
        plain[i + 1].trim().length > 0 &&
        !AGENT_TURN_BREAK.test(plain[i + 1])
      ) {
        i++
        out[i] = { tone: 'blue', kind: 'user' }
      }
      continue
    }

    const barHeader = line.match(BAR_CALLOUT_HEADER)
    if (barHeader) {
      const tone = toneForKeyword(barHeader[1] ?? barHeader[2] ?? '')
      if (tone) {
        activeBarTone = tone
        out[i] = { tone, kind: 'callout' }
        continue
      }
    }

    if (activeBarTone && BAR_CONTINUATION.test(line)) {
      out[i] = { tone: activeBarTone, kind: 'callout' }
      continue
    }
    activeBarTone = null

    const emoji = line.match(EMOJI_PREFIX)
    if (emoji) {
      const tone = EMOJI_TONES[emoji[1]]
      if (tone) {
        out[i] = { tone, kind: 'callout' }
        continue
      }
    }

    const bracket = line.match(BRACKET_LINE_PREFIX)
    if (bracket) {
      const tone = toneForKeyword(bracket[1] ?? bracket[2] ?? '')
      if (tone) {
        out[i] = { tone, kind: 'callout' }
        continue
      }
    }

    if (WAITING_PREFIX.test(line)) {
      out[i] = { tone: 'amber', kind: 'callout' }
      continue
    }

    if (DIFF_ADD.test(line)) {
      out[i] = { tone: 'green', kind: 'diff' }
      continue
    }

    if (DIFF_DEL.test(line)) {
      const inDiff =
        out[i - 1]?.kind === 'diff' || isDiffLine(i - 1) || isDiffLine(i + 1) || isDiffLine(i + 2)
      if (inDiff) {
        out[i] = { tone: 'red', kind: 'diff' }
        continue
      }
    }

    if (ERROR_LINE.test(line)) {
      out[i] = { tone: 'red', kind: 'status' }
      continue
    }

    if (WARN_LINE.test(line)) {
      out[i] = { tone: 'amber', kind: 'status' }
      continue
    }

    const prose = line.match(PROSE_LABEL)
    if (prose) {
      const tone = toneForKeyword(prose[1])
      if (tone) {
        out[i] = { tone, kind: 'callout' }
        continue
      }
    }

    if (SECTION_GUARDRAIL.test(line)) {
      out[i] = { tone: 'red', kind: 'callout' }
      continue
    }

    if (SECTION_PLAN.test(line)) {
      out[i] = { tone: 'purple', kind: 'callout' }
      continue
    }

    if (COMPLETED_ACTION.test(line)) {
      out[i] = { tone: 'green', kind: 'callout' }
      continue
    }

    if (QUESTION_ASK.test(line) || OFFER_ASK.test(line)) {
      out[i] = { tone: 'amber', kind: 'callout' }
      continue
    }

    if (NUMBERED_TOPIC.test(line) && !plain[i - 1]?.trim()) {
      out[i] = { tone: 'blue', kind: 'topic' }
    }
  }

  markCalloutEdges(out)
  return out
}

export function findInlineHighlights(plain: string): InlineHighlight[] {
  const hits: InlineHighlight[] = []
  const overlaps = (start: number, end: number): boolean =>
    hits.some((h) => start < h.end && end > h.start)

  for (const m of plain.matchAll(INLINE_TAG)) {
    const start = m.index
    const end = start + m[0].length
    if (m[1] && m[2]) {
      const tone = toneForKeyword(m[1])
      if (tone) hits.push({ start, end, tone, kind: 'pill', display: m[2].trim() })
    } else if (m[3] && m[3] === m[3].toUpperCase()) {
      const tone = toneForKeyword(m[3])
      if (tone) hits.push({ start, end, tone, kind: 'pill', display: m[3] })
    } else if (m[4]) {
      const tone = toneForKeyword(m[4])
      if (tone) hits.push({ start, end, tone, kind: 'pill', display: `${m[4]}:` })
    } else if (m[6]) {
      const tone = m[5] ? (toneForKeyword(m[5]) ?? 'amber') : 'amber'
      hits.push({ start, end, tone, kind: 'mark', display: m[6] })
    }
  }

  const pushIfFree = (hit: InlineHighlight): void => {
    if (!overlaps(hit.start, hit.end)) hits.push(hit)
  }

  const lead = plain.match(BULLET_LEAD_TOPIC)
  if (lead) {
    pushIfFree({
      start: lead[1].length,
      end: lead[1].length + lead[2].length,
      tone: 'purple',
      kind: 'topic'
    })
  }

  for (const m of plain.matchAll(INLINE_NEG)) {
    const tone: HighlightTone = m[0].toLowerCase() === '0 errors' ? 'green' : 'red'
    pushIfFree({ start: m.index, end: m.index + m[0].length, tone, kind: 'metric' })
  }

  for (const m of plain.matchAll(INLINE_DOMAIN)) {
    pushIfFree({ start: m.index, end: m.index + m[0].length, tone: 'blue', kind: 'pill' })
  }

  for (const m of plain.matchAll(INLINE_SHA)) {
    pushIfFree({ start: m.index, end: m.index + m[0].length, tone: 'green', kind: 'pill' })
  }

  for (const m of plain.matchAll(INLINE_METRIC)) {
    pushIfFree({ start: m.index, end: m.index + m[0].length, tone: 'amber', kind: 'metric' })
  }

  for (const m of plain.matchAll(INLINE_QUOTED)) {
    pushIfFree({ start: m.index, end: m.index + m[0].length, tone: 'amber', kind: 'metric' })
  }

  for (const m of plain.matchAll(INLINE_IDENT)) {
    pushIfFree({ start: m.index, end: m.index + m[0].length, tone: 'purple', kind: 'pill' })
  }

  return hits.sort((a, b) => a.start - b.start)
}

function cleanSignalText(line: string): string {
  return line
    .replace(/^\s*(?:[-•*>│┃|]\s*)+/, '')
    .replace(/\[(green|blue|amber|red|purple):([^\]\n]{1,48})\]/gi, '$2')
    .replace(/==(?:(?:green|blue|amber|red|purple):)?([^=\n]{1,80})==/gi, '$1')
    .replace(/\*\*/g, '')
    .trim()
}

export function extractThreadSignals(
  turns: readonly AgentTranscriptTurn[],
  limit = 8
): ThreadSignal[] {
  const out: ThreadSignal[] = []
  const seen = new Set<string>()
  for (let t = turns.length - 1; t >= 0 && out.length < limit; t--) {
    const turn = turns[t]
    if (turn.role === 'you') continue
    const rawLines = turn.text.split('\n')
    const classified = classifyScreenLines(rawLines)
    for (let i = rawLines.length - 1; i >= 0 && out.length < limit; i--) {
      const hl = classified[i]
      if (!hl || hl.kind === 'diff' || hl.kind === 'topic' || hl.kind === 'user') continue
      const text = cleanSignalText(rawLines[i])
      if (text.length < 4 || /^\[![A-Za-z]+\]$/.test(text)) continue
      const key = `${hl.tone}:${text.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ tone: hl.tone, text, at: turn.at })
    }
  }
  return out
}
