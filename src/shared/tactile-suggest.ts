import { ONE_EMOJI_RE, extractJsonArray } from './swipe-suggest'

export type TactileSurface = 'single' | 'grid'

export type TactilePhase =
  | 'permission_prompt'
  | 'explicit_choices'
  | 'error_or_fail'
  | 'question_waiting'
  | 'working_early'
  | 'working_long'
  | 'done_edits'
  | 'done_plan_or_research'
  | 'fresh_empty'

export interface TactileSuggestion {
  id: string
  label: string
  emoji?: string
  sendText?: string
  action?: 'zoom' | 'cancel'
  chargeable?: boolean
  escalations?: readonly [string, string, string]
}

export interface TactileChoice {
  key: string
  label: string
  sendText: string
}

export interface TactileSuggestContext {
  phase: TactilePhase
  surface: TactileSurface
  subject?: string
  repo?: string
  branch?: string
  agent?: string
  model?: string
  workingMs?: number
  lastUser?: string
  lastAgent?: string
  filesTouched?: readonly string[]
  recentCards?: readonly string[]
  paneTail?: string
  extractedChoices?: readonly TactileChoice[]
}

export interface TactileSuggestResult {
  phase: TactilePhase
  source: 'deterministic' | 'ai'
  fingerprint?: string
  primary: TactileSuggestion[]
  secondary: TactileSuggestion[]
}

const MAX_LABEL_CHARS = 34
const MAX_SEND_CHARS = 220

const PERMISSION_RE =
  /(?:\[y\/n\]|\[Y\/n\]|\[y\/N\]|\(y\/n\)|allow once|allow always|always allow|do you want to (?:proceed|run|allow|continue)|approve this|press enter to confirm|yes,\s*allow)/i

const ERROR_RE =
  /(?:\bFAIL\b|\berror TS\d+\b|\bTypeError:|\bReferenceError:|\bSyntaxError:|\bCommand failed\b|\bexit code [1-9]\d*\b|\bBuild failed\b|\btests? failed\b|\bTraceback \(most recent|\bENOENT\b|\bERR_[A-Z_]+\b|\bpanic:|\bAssertionError\b)/

const QUESTION_END_RE = /\?\s*$/
const QUESTION_LEAD_RE =
  /\b(?:want me to|should i|would you like|do you want|which (?:one|option|approach)|ready to|proceed with|shall i|let me know (?:if|which))\b/i

const EDIT_SIGNAL_RE =
  /\b(?:edited|updated|created|modified|fixed|committed|pushed|deployed|wrote|added|removed|refactored|patched)\b/i

function truncateLabel(raw: string, max = MAX_LABEL_CHARS): string {
  const clean = raw
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[-:\u2013\u2014•\s]+|[-:\u2013\u2014•\s]+$/g, '')
    .trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max - 1)
  const sp = cut.lastIndexOf(' ')
  return `${(sp > 10 ? cut.slice(0, sp) : cut).trim()}…`
}

export function extractExplicitChoices(text: string | undefined): TactileChoice[] {
  if (!text) return []
  const tail = text.slice(-1400)
  const lines = tail.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) return []

  const numbered: TactileChoice[] = []
  const lettered: TactileChoice[] = []

  for (const line of lines.slice(-16)) {
    if (line.length > 180) continue
    const numMatch = line.match(/^(?:option\s+)?([1-4])[.)\]:]\s+(.+)$/i)
    if (numMatch) {
      const key = numMatch[1]
      const body = numMatch[2].split(/\s+[\u2013\u2014-]\s+|\s*:\s+/)[0] || numMatch[2]
      const label = truncateLabel(body, 28)
      if (label.length >= 2) {
        numbered.push({
          key,
          label,
          sendText: `Go with option ${key}: ${truncateLabel(numMatch[2], 120)}`
        })
      }
      continue
    }
    const letMatch = line.match(/^(?:option\s+)?([A-D])[.)\]:]\s+(.+)$/i)
    if (letMatch) {
      const key = letMatch[1].toUpperCase()
      const body = letMatch[2].split(/\s+[\u2013\u2014-]\s+|\s*:\s+/)[0] || letMatch[2]
      const label = truncateLabel(body, 28)
      if (label.length >= 2) {
        lettered.push({
          key,
          label,
          sendText: `Go with option ${key}: ${truncateLabel(letMatch[2], 120)}`
        })
      }
    }
  }

  const pick = numbered.length >= 2 ? numbered : lettered.length >= 2 ? lettered : []
  const deduped: TactileChoice[] = []
  const seen = new Set<string>()
  for (const c of pick) {
    if (seen.has(c.key)) continue
    seen.add(c.key)
    deduped.push(c)
    if (deduped.length === 3) break
  }
  return deduped.length >= 2 ? deduped : []
}

export function detectTactilePhase(input: {
  health: string
  workingMs?: number
  lastUser?: string
  lastAgent?: string
  filesTouched?: readonly string[]
  paneTail?: string
  extractedChoices?: readonly TactileChoice[]
  hasHistory?: boolean
}): TactilePhase {
  const pane = input.paneTail ?? ''
  const agent = input.lastAgent ?? ''
  const effective = agent.trim() || pane.trim()
  const paneTailEnd = pane.slice(-500)

  if (PERMISSION_RE.test(paneTailEnd)) return 'permission_prompt'

  if (input.health === 'working') {
    return (input.workingMs ?? 0) >= 90_000 ? 'working_long' : 'working_early'
  }

  if ((input.extractedChoices?.length ?? 0) >= 2) return 'explicit_choices'

  if (ERROR_RE.test(pane.slice(-900)) || ERROR_RE.test(agent.slice(-900))) {
    return 'error_or_fail'
  }

  const tailEnd = effective.slice(-450).trim()
  if (
    input.health === 'waiting' ||
    input.health === 'your-turn' ||
    QUESTION_END_RE.test(tailEnd) ||
    QUESTION_LEAD_RE.test(tailEnd)
  ) {
    return 'question_waiting'
  }

  if ((input.filesTouched?.length ?? 0) > 0 || (effective.length > 0 && EDIT_SIGNAL_RE.test(tailEnd))) {
    return 'done_edits'
  }

  if (effective.length > 0 || (input.lastUser?.trim().length ?? 0) > 0 || input.hasHistory) {
    return 'done_plan_or_research'
  }

  return 'fresh_empty'
}

export function deterministicTactileOptions(ctx: TactileSuggestContext): TactileSuggestResult {
  if (ctx.phase === 'permission_prompt') {
    return {
      phase: ctx.phase,
      source: 'deterministic',
      primary: [
        { id: 'perm-yes', label: 'Approve once', emoji: '✅', sendText: 'y', chargeable: false },
        { id: 'perm-always', label: 'Always allow', emoji: '🔓', sendText: 'Yes, allow and proceed.', chargeable: false },
        { id: 'perm-no', label: 'Deny & explain', emoji: '🛑', sendText: 'No, stop and explain what this command does first.', chargeable: false }
      ],
      secondary: []
    }
  }

  if (ctx.phase === 'explicit_choices' && (ctx.extractedChoices?.length ?? 0) >= 2) {
    const primary: TactileSuggestion[] = (ctx.extractedChoices ?? []).slice(0, 3).map((c, idx) => ({
      id: `choice-${idx}`,
      label: c.label,
      emoji: idx === 0 ? '🎯' : idx === 1 ? '⚡' : '🔀',
      sendText: c.sendText,
      chargeable: true
    }))
    return {
      phase: ctx.phase,
      source: 'deterministic',
      primary,
      secondary: []
    }
  }

  if (ctx.phase === 'working_early' || ctx.phase === 'working_long') {
    return {
      phase: ctx.phase,
      source: 'deterministic',
      primary: [
        {
          id: 'work-status',
          label: '1-line status',
          emoji: '📋',
          sendText: 'Give me a 1-line status update.',
          chargeable: false,
          escalations: [
            'Give me a 3-bullet status update with what changed so far.',
            'Give me a clear breakdown of progress, blockers, and remaining steps.',
            'Pause and give a full audit of everything done, risks found, and next moves.'
          ]
        },
        { id: 'work-pause', label: 'Pause after step', emoji: '⏸️', sendText: 'Pause after this step and check in.', chargeable: false },
        { id: 'work-cancel', label: 'Cancel run', emoji: '⏹️', action: 'cancel', chargeable: false }
      ],
      secondary: []
    }
  }

  return {
    phase: ctx.phase,
    source: 'deterministic',
    primary: [],
    secondary: []
  }
}

export function tactileSuggestPrompt(ctx: TactileSuggestContext, fresh = false): string {
  const payload = JSON.stringify(
    {
      phase: ctx.phase,
      repo: ctx.repo,
      branch: ctx.branch,
      agent: ctx.agent,
      subject: ctx.subject,
      working_seconds: ctx.workingMs ? Math.round(ctx.workingMs / 1000) : undefined,
      last_user_message: ctx.lastUser?.slice(-700) || undefined,
      last_agent_message: ctx.lastAgent?.slice(-1400) || undefined,
      files_touched: ctx.filesTouched?.length ? ctx.filesTouched.slice(-8) : undefined,
      recent_cards: ctx.recentCards?.length ? ctx.recentCards.slice(-3) : undefined,
      screen_tail: ctx.paneTail?.slice(-900) || undefined
    },
    null,
    2
  )

  return [
    'You generate 3 one-tap command buttons for a tactile HUD over a live coding agent terminal.',
    'Context:',
    payload,
    '',
    'Return ONLY a JSON array of 3 objects, each with a genuinely DIFFERENT next move tailored to this exact moment:',
    '{"emoji": "<1 emoji>", "label": "<2-4 words, max 26 chars>", "sendText": "<specific instruction to send, max 160 chars>", "chargeable": true|false}',
    '',
    'Phase rules:',
    '- explicit_choices: map the agent’s actual proposed options into the buttons (use their real names in label + sendText).',
    '- error_or_fail: reference the specific error/file/test; offer fix, root-cause inspection, or revert.',
    '- question_waiting: 1) approve/pick the best concrete answer, 2) simpler/safer alternative, 3) clarify/inspect.',
    '- working_early / working_long: suggest steering moves that match what the user just asked (NEVER suggest "Commit when green" for a question, research, or brainstorm).',
    '- done_plan_or_research: 1) execute the plan, 2) simpler cut, 3) critique or specific follow-up.',
    '- done_edits: 1) verify/test the exact thing changed, 2) inspect diff/edge case, 3) commit/ship.',
    '',
    'Hard rules:',
    '- JSON array ONLY. No markdown fence, no prose.',
    '- label must be ultra-scannable (2-4 words, <=26 chars).',
    '- sendText must be concrete and reference actual files, options, or topics from the context, never generic boilerplate.',
    '- chargeable=true ONLY for creative/build/fix/ship/plan actions where "make it 10x/100x/1000x better" makes sense. Set chargeable=false for status, approve, explain, diff, revert, pause.',
    '- If context is too empty to be specific, return [].',
    ...(fresh ? ['- The user requested FRESH ideas: give 3 genuinely different, non-obvious specific angles.'] : [])
  ].join('\n')
}

export function parseTactileSuggestions(raw: string): TactileSuggestion[] {
  const stripped = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const arr = extractJsonArray(stripped)
  if (!arr) return []
  const out: TactileSuggestion[] = []
  const seen = new Set<string>()
  for (const item of arr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const rawLabel = typeof rec.label === 'string' ? rec.label.trim() : ''
    const rawSend = typeof rec.sendText === 'string' ? rec.sendText.trim() : rawLabel
    if (!rawLabel || !rawSend || rawSend.length > MAX_SEND_CHARS || rawLabel.endsWith(':')) continue
    const label = truncateLabel(rawLabel, MAX_LABEL_CHARS)
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const rawEmoji = typeof rec.emoji === 'string' ? rec.emoji.trim() : ''
    const emoji = rawEmoji && ONE_EMOJI_RE.test(rawEmoji) ? rawEmoji : undefined
    out.push({
      id: `ai-${out.length}`,
      label,
      emoji,
      sendText: rawSend,
      chargeable: typeof rec.chargeable === 'boolean' ? rec.chargeable : true
    })
    if (out.length === 3) break
  }
  return out
}
