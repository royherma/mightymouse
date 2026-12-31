export const TRANSCRIPT_FORMAT_KEY = 'transcriptFormat:'
export const SEND_PHRASES_DEFAULT = 'send it, press enter, hit enter'
export const SEND_HERE_PHRASES_DEFAULT = 'send it here, paste it here, send here'
export const START_PHRASES_DEFAULT = 'start typing, start dictating, start talking, type this'
export const PASTE_PHRASES_DEFAULT = 'paste it'
export const CANCEL_PHRASES_DEFAULT = 'cancel dictation, cancel recording'
export const SOUND_TRIGGER_THRESHOLDS = { strict: 0.74, balanced: 0.66, loose: 0.58 } as const
const MAX_START_LEAD_WORDS = 2

export interface TranscriptFormat {
  id: string
  title: string
  hint: string
  defaultOn: boolean
  /** Spoken phrases that switch it on for one dictation. Absent = runs on every dictation. */
  triggers?: string[]
  /** Its phrases, spoken as the last words, are removed and the app presses Enter after pasting. */
  endSubmit?: boolean
  englishOnly?: boolean
  apply: (text: string) => string
}

const FILLER = String.raw`\b(?:u+m+|u+h+m*|e+rm+|e{2,}r+|h+m{2,}|m{3,})\b`
const LEADING_FILLER = new RegExp(String.raw`(^|[.!?]\s+)(?:${FILLER}[,.]?\s*)+([a-z]?)`, 'gi')
const INNER_FILLER = new RegExp(String.raw`(?:\s*,)?\s*${FILLER}(?:\s*,)?(?=\s|[.!?]|$)`, 'gi')

export function stripFillers(text: string): string {
  return tidy(
    text
      .replace(LEADING_FILLER, (_, lead: string, next: string) => lead + next.toUpperCase())
      .replace(INNER_FILLER, '')
  )
}

export function casual(text: string): string {
  return tidy(text.toLowerCase().replace(/[.,;:!]+(?=\s|$)/g, ''))
}

export function dropLonePeriod(text: string): string {
  const trimmed = text.trimEnd()
  const body = trimmed.replace(/\.+$/, '')
  if (body === trimmed || /[.!?]\s/.test(body)) return text
  return body
}

export const TRANSCRIPT_FORMATS: TranscriptFormat[] = [
  {
    id: 'fillers',
    title: 'Remove ums and uhs',
    hint: 'Your dictation pastes without the um, uh and hmm.',
    defaultOn: true,
    englishOnly: true,
    apply: stripFillers
  },
  {
    id: 'bro',
    title: 'Bro mode',
    hint: 'Say "bro mode" while you talk and it pastes all lowercase with barely any punctuation. Made for texts and Slack.',
    defaultOn: true,
    triggers: ['bro mode', 'bro mod'],
    apply: casual
  },
  {
    id: 'lonePeriod',
    title: 'No period on one-liners',
    hint: 'A single sentence pastes without the period at the end. Question marks and exclamation points stay.',
    defaultOn: true,
    apply: dropLonePeriod
  },
  {
    id: 'pressEnter',
    title: 'Say "send it" to send',
    hint: 'End with "send it" and it pastes, then presses Enter for you. Handy when one hand is busy.',
    defaultOn: false,
    englishOnly: true,
    endSubmit: true,
    apply: (text) => text
  }
]

export function isFormatOn(
  f: TranscriptFormat,
  saved: Record<string, boolean> | undefined
): boolean {
  return saved?.[f.id] ?? f.defaultOn
}

function tidy(text: string): string {
  return text
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/^[\s.,;:!?]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function triggerPattern(phrase: string): RegExp {
  const words = phrase.split(/\s+/).map((w) => w.replace(/[^a-z0-9]/gi, ''))
  return new RegExp(String.raw`[,.!?]*\s*\b${words.join(String.raw`[\s\-]*`)}\b[,.!?]*`, 'gi')
}

export function formatTranscript(
  text: string,
  lang: string,
  saved: Record<string, boolean> | undefined
): string {
  let out = text
  const fired: TranscriptFormat[] = []
  for (const f of TRANSCRIPT_FORMATS) {
    if (!isFormatOn(f, saved) || (f.englishOnly && lang !== 'en') || f.endSubmit) continue
    if (!f.triggers) {
      out = f.apply(out)
      continue
    }
    const before = out
    for (const phrase of f.triggers) out = out.replace(triggerPattern(phrase), ' ')
    if (out !== before) fired.push(f)
  }
  for (const f of fired) out = f.apply(out)
  return fired.length ? tidy(out) : out
}

export function takeEndSendHere(
  text: string,
  lang: string,
  saved: Record<string, boolean> | undefined,
  phrases = SEND_HERE_PHRASES_DEFAULT
): { text: string; sendHere: boolean } {
  for (const f of TRANSCRIPT_FORMATS) {
    if (!f.endSubmit || !isFormatOn(f, saved) || (f.englishOnly && lang !== 'en')) continue
    for (const phrase of phrases.split(',')) {
      const parts = phrase
        .trim()
        .split(/\s+/)
        .map((w) => w.replace(/[^a-z0-9']/gi, ''))
        .filter(Boolean)
      if (!parts.length) continue
      const words = parts.join(String.raw`[\s\-]*`)
      const end = new RegExp(
        String.raw`,*\s*(?:\b(?:and\s+then|and\s+now|then|and|now),?\s+)?\b${words}[\s,.!?]*$`,
        'i'
      )
      if (!end.test(text)) continue
      if (TOLD_NOT_TO.test(text.replace(end, ''))) return { text, sendHere: false }
      const body = tidy(text.replace(end, ''))
      const lone = TRANSCRIPT_FORMATS.find((g) => g.id === 'lonePeriod')
      return { text: lone && isFormatOn(lone, saved) ? dropLonePeriod(body) : body, sendHere: true }
    }
  }
  return { text, sendHere: false }
}

export function takeEndSubmit(
  text: string,
  lang: string,
  saved: Record<string, boolean> | undefined,
  phrases: string
): { text: string; submit: boolean } {
  for (const f of TRANSCRIPT_FORMATS) {
    if (!f.endSubmit || !isFormatOn(f, saved) || (f.englishOnly && lang !== 'en')) continue
    const patterns = phrases
      .split(',')
      .map((phrase) =>
        phrase
          .trim()
          .split(/\s+/)
          .map((w) => w.replace(/[^a-z0-9']/gi, ''))
          .filter(Boolean)
      )
      .filter((parts) => parts.length > 0)
      .map(
        (parts) =>
          new RegExp(
            String.raw`,*\s*(?:\b(?:and\s+then|and\s+now|then|and|now),?\s+)?\b${parts.join(String.raw`[\s\-]*`)}(?:[\s,]+please)?[\s,.!?…"']*$`,
            'i'
          )
      )
    let body = text
    let matched = false
    let changed = true
    while (changed) {
      changed = false
      for (const end of patterns) {
        if (!end.test(body)) continue
        body = tidy(body.replace(end, ''))
        matched = true
        changed = true
        break
      }
    }
    if (matched) {
      const lone = TRANSCRIPT_FORMATS.find((g) => g.id === 'lonePeriod')
      return { text: lone && isFormatOn(lone, saved) ? dropLonePeriod(body) : body, submit: true }
    }
  }
  return { text, submit: false }
}

const AUTO_SEND_END = new RegExp(
  String.raw`,*\s*(?:\b(?:and\s+then|and\s+now|then|and|now),?\s+)?\bauto[\s\-]?send[\s,.!?]*$`,
  'i'
)

const TOLD_NOT_TO = /(?:\b(?:not|never|dont|without)|n['’]t)(?:\s+(?:want|need|you|to|ever))*\s*$/i

const AUTO_SEND_START =
  /^(?:please\s+)?auto[\s-]?send(?:\s+(?:this|that))?(?:[\s]*[,:-][\s]*|\s+(?!(?:is|was|are|were|has|have|had|does|do|did|can|could|will|would|should|may|might|doesn['’]t|don['’]t|didn['’]t|can['’]t|won['’]t|isn['’]t|wasn['’]t|aren['’]t|button|mode|feature|option|setting|toggle|cue|delay|timer|broke|broken|fails|failed|stopped|keeps)\b))/i

export function hasAutoSendEndCue(text: string): boolean {
  const trimmed = text.trim()
  if (!AUTO_SEND_END.test(trimmed)) return false
  return !TOLD_NOT_TO.test(trimmed.replace(AUTO_SEND_END, ''))
}

export function takeAutoSendCue(text: string): { text: string; autoSend: boolean } {
  const trimmed = text.trim()
  if (AUTO_SEND_START.test(trimmed)) {
    const after = tidy(trimmed.replace(AUTO_SEND_START, ''))
    if (after.length > 0) return { text: after, autoSend: true }
  }
  if (!AUTO_SEND_END.test(trimmed)) return { text, autoSend: false }
  const before = trimmed.replace(AUTO_SEND_END, '')
  if (TOLD_NOT_TO.test(before)) return { text, autoSend: false }
  const cleaned = tidy(before)
  return { text: cleaned || text, autoSend: cleaned.length > 0 }
}

export function matchStartPhrase(text: string, phrases: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  for (const phrase of phrases.split(',')) {
    const parts = phrase
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9']/gi, ''))
      .filter(Boolean)
    if (!parts.length) continue
    const words = parts.join(String.raw`[\s\-]*`)
    const re = new RegExp(String.raw`(?:^|[\s,.!?])\b${words}\b[\s,.!?]*$`, 'i')
    if (!re.test(trimmed)) continue
    const before = trimmed.replace(re, '')
    if (TOLD_NOT_TO.test(before)) continue
    const leadWords = before.trim().split(/\s+/).filter(Boolean).length
    if (leadWords <= MAX_START_LEAD_WORDS) return true
  }
  return false
}

export function matchCancelPhrase(text: string, phrases = CANCEL_PHRASES_DEFAULT): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  for (const phrase of phrases.split(',')) {
    const parts = phrase
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9']/gi, ''))
      .filter(Boolean)
    if (!parts.length) continue
    const words = parts.join(String.raw`[\s\-]*`)
    const re = new RegExp(String.raw`(?:^|[\s,.!?])\b${words}\b[\s,.!?]*$`, 'i')
    if (!re.test(trimmed)) continue
    const before = trimmed.replace(re, '')
    if (!TOLD_NOT_TO.test(before)) return true
  }
  return false
}
