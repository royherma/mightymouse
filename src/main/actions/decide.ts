// Jev only picks from closed lists (choice), scores (score), or already-known
// text (transcript/selection) — it never invents a string.
import { CONFIG } from '../../shared/config'
import type {
  ActionContextSnapshot,
  ActionDefinition,
  ActionHabit,
  ActionSlotValues,
  ActionTrigger,
  ChoiceSlotSpec,
  ScoreSlotSpec
} from '../../shared/action-engine'
import { rankOptions } from '../../shared/rank-options'
import { slotValueBoost } from './personal-model'

const NONE_ACTION_ID = 'none'

export interface ActionQuestions {
  state: Record<string, unknown>
  questions: Record<string, unknown>
}

function slotQuestionKey(actionId: string, slotKey: string): string {
  return `slot__${actionId}__${slotKey}`
}

function buildActionCriteria(actions: readonly ActionDefinition[]): Record<string, string> {
  const criteria: Record<string, string> = {
    [NONE_ACTION_ID]: 'Nothing here is what the user wants.'
  }
  for (const action of actions) criteria[action.id] = action.when
  return criteria
}

function buildChoiceQuestion(
  actionTitle: string,
  actionId: string,
  frontApp: string,
  slot: ChoiceSlotSpec,
  transcript: string
): Record<string, unknown> {
  const options = rankOptions(slot.options, transcript, CONFIG.ACTIONS.MAX_SLOT_OPTIONS, (value) =>
    slotValueBoost(frontApp, actionId, slot.key, value)
  )
  const criteria: Record<string, string> = {}
  for (const opt of options) criteria[opt.value] = opt.label
  return {
    type: 'choice',
    instructions: `For "${actionTitle}": ${slot.ask}`,
    criteria
  }
}

// Jev scores against an ordered rubric, not a numeric range: `criteria` is
// required and `min`/`max` are not schema fields (sending them 422s the whole
// call). We keep min/max as our own domain model and turn them into labelled
// levels here, then map the answer's level position back onto the range.
const SCORE_LEVELS = 5

function buildScoreQuestion(actionTitle: string, slot: ScoreSlotSpec): Record<string, unknown> {
  const step = (slot.max - slot.min) / (SCORE_LEVELS - 1)
  const criteria = Array.from(
    { length: SCORE_LEVELS },
    (_, i) => `${Math.round(slot.min + step * i)}${slot.unit}`
  )
  return {
    type: 'score',
    instructions: `For "${actionTitle}": ${slot.ask}`,
    criteria
  }
}

// `score` comes back as a position across the criteria levels (0..n-1), which
// may land between them. Anything outside that range is Jev disagreeing with
// the rubric, so it's clamped rather than trusted.
function scoreToSlotValue(score: number, slot: ScoreSlotSpec): number {
  const position = Math.min(SCORE_LEVELS - 1, Math.max(0, score))
  const value = slot.min + (position / (SCORE_LEVELS - 1)) * (slot.max - slot.min)
  return Math.round(value)
}

// A choice question's size is its criteria map, and accessibility labels run
// from 3 to 300 chars — so an option COUNT cannot keep the body under the
// proxy's limit. Drop the lowest-ranked options (rankOptions already ordered
// them, best first) off the largest question until the whole map fits.
function trimToByteBudget(questions: Record<string, unknown>): void {
  const budget = CONFIG.ACTIONS.MAX_QUESTIONS_BYTES
  if (JSON.stringify(questions).length <= budget) return

  for (;;) {
    let biggestKey = ''
    let biggestCount = 0
    for (const [key, q] of Object.entries(questions)) {
      const criteria = (q as { criteria?: unknown }).criteria
      if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)) continue
      const count = Object.keys(criteria).length
      if (count > biggestCount) {
        biggestCount = count
        biggestKey = key
      }
    }
    if (biggestKey === '' || biggestCount <= 1) return

    const question = questions[biggestKey] as { criteria: Record<string, string> }
    const keys = Object.keys(question.criteria)
    for (const key of keys.slice(Math.max(1, Math.ceil(keys.length * 0.75)))) {
      delete question.criteria[key]
    }

    if (JSON.stringify(questions).length <= budget) return
  }
}

export type VoiceLane = 'act' | 'answer' | 'look' | 'do' | 'agent'

const VOICE_LANE_CRITERIA: Record<VoiceLane, string> = {
  act: 'one quick local action: open or switch to an app, website or app feature, volume, media play/pause/next, lock, screenshot, close/new tab/window, type given text',
  answer: 'just talk back: greeting, small talk, a fact, math, time or date, a definition, a joke; needs no screen and no clicking',
  look: 'a question about what is on the screen right now ("this", "here", "on my screen")',
  do: 'several steps on the computer: search a site, write and send, book, fill a form, make a document, anything in a new tab',
  agent: 'hand to a coding agent or project: mentions an agent, Claude, Codex, Cursor, terminal, a repo or project, a build, tests, deploy'
}

let voiceMemory: { said: string; did: string; at: number } | null = null
const VOICE_MEMORY_MS = 10 * 60_000

export function rememberVoiceTurn(said: string, did: string): void {
  voiceMemory = { said, did, at: Date.now() }
}

function previousTurn(): { previous_turn?: { said: string; did: string; seconds_ago: number } } {
  const ago = voiceMemory ? Date.now() - voiceMemory.at : Infinity
  return voiceMemory && ago < VOICE_MEMORY_MS ? { previous_turn: { said: voiceMemory.said, did: voiceMemory.did, seconds_ago: Math.round(ago / 1000) } } : {}
}

// One Jev call asks about every candidate action's slots speculatively; only
// the winning action's answers get read, so the rest cost nothing extra.
export function buildActionQuestions(
  actions: readonly ActionDefinition[],
  ctx: ActionContextSnapshot,
  habits: readonly ActionHabit[],
  transcript: string,
  trigger: ActionTrigger
): ActionQuestions {
  const state: Record<string, unknown> = {
    context: { ...ctx, selectionText: ctx.selectionText.slice(0, CONFIG.ACTIONS.MAX_STATE_SELECTION_CHARS) },
    habits,
    trigger,
    ...(trigger === 'idle' ? {} : { transcript }),
    ...(trigger === 'voice' ? previousTurn() : {})
  }

  const questions: Record<string, unknown> = {
    action: {
      type: 'choice',
      instructions:
        trigger === 'idle'
          ? 'Given only what is on screen right now, choose the action the user would clearly ' +
            'want next. Choose "none" unless an action is clearly useful right now — the user ' +
            "hasn't asked for anything, so a wrong guess costs more than staying quiet."
          : 'Which action, if any, is the user asking for. Choose "none" when nothing here is ' +
            'what the user wants.',
      criteria: buildActionCriteria(actions)
    }
  }

  if (trigger !== 'idle') {
    questions['is_command'] = {
      type: 'noul',
      instructions:
        'This text is an instruction telling the computer to do something, not text meant to ' +
        'be typed, pasted or sent as-is.'
    }
  }

  if (trigger === 'voice') {
    questions['lane'] = {
      type: 'choice',
      instructions: 'Which lane should this spoken request go to.',
      criteria: VOICE_LANE_CRITERIA
    }
  }

  for (const action of actions) {
    for (const slot of action.slots) {
      if (slot.kind === 'choice') {
        questions[slotQuestionKey(action.id, slot.key)] = buildChoiceQuestion(
          action.title,
          action.id,
          ctx.frontApp,
          slot,
          transcript
        )
      } else if (slot.kind === 'score') {
        questions[slotQuestionKey(action.id, slot.key)] = buildScoreQuestion(action.title, slot)
      }
    }
  }

  trimToByteBudget(questions)

  return { state, questions }
}

interface ChoiceAnswer {
  choice?: unknown
  probabilities?: unknown
  confidence?: unknown
}

interface ScoreAnswer {
  score?: unknown
}

function coerceProbability(answers: Record<string, unknown>, actionId: string): number {
  const action = answers['action'] as ChoiceAnswer | undefined
  const probs = action?.probabilities
  if (!probs || typeof probs !== 'object') return 0
  const value = (probs as Record<string, unknown>)[actionId]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export interface ParsedActionAnswer {
  actionId: string
  probability: number
  slots: ActionSlotValues
  confidences: Record<string, number>
  chosen: boolean
}

function parseSlots(
  action: ActionDefinition,
  answers: Record<string, unknown>
): { slots: ActionSlotValues; confidences: Record<string, number> } {
  const slots: ActionSlotValues = {}
  const confidences: Record<string, number> = {}
  for (const slot of action.slots) {
    const key = slotQuestionKey(action.id, slot.key)
    if (!Object.prototype.hasOwnProperty.call(answers, key)) continue
    const raw = answers[key]

    if (slot.kind === 'choice') {
      const value = (raw as ChoiceAnswer | undefined)?.choice
      if (typeof value === 'string' && slot.options.some((o) => o.value === value)) {
        slots[slot.key] = value
        const confidence = (raw as ChoiceAnswer | undefined)?.confidence
        if (typeof confidence === 'number' && Number.isFinite(confidence)) {
          confidences[slot.key] = confidence
        }
      }
    } else if (slot.kind === 'score') {
      const value = (raw as ScoreAnswer | undefined)?.score
      if (typeof value === 'number' && Number.isFinite(value)) {
        slots[slot.key] = scoreToSlotValue(value, slot)
      }
    }
  }
  return { slots, confidences }
}

// Anything Jev returns that wasn't in the offered choice/option list is
// dropped, never trusted. Reserved actions ride along with their own odds even
// when Jev picked something else or "none".
export function parseActionAnswers(
  actions: readonly ActionDefinition[],
  answers: Record<string, unknown>
): ParsedActionAnswer[] {
  if (!Object.prototype.hasOwnProperty.call(answers, 'action')) return []
  const actionAnswer = answers['action'] as ChoiceAnswer | undefined
  const chosenId = typeof actionAnswer?.choice === 'string' ? actionAnswer.choice : ''
  const reserved: readonly string[] = CONFIG.ACTIONS.RESERVED_ACTION_IDS

  const results: ParsedActionAnswer[] = []
  for (const action of actions) {
    const chosen = action.id === chosenId
    const probability = coerceProbability(answers, action.id)
    if (!chosen && !(reserved.includes(action.id) && probability >= CONFIG.ACTIONS.RESERVED_MIN_PROBABILITY)) {
      continue
    }
    results.push({ actionId: action.id, probability, ...parseSlots(action, answers), chosen })
  }
  return results
}

export const PLAN_STEPS = 4
export const PLAN_ANSWER = 'answer'
export const PLAN_AGENT = 'agent'
export const PLAN_WEB = 'web'
const PLAN_SLOT_OPTIONS = 20
const PLAN_REPEAT_SURE = 0.8
const PLAN_PART_SPLIT = /\s*(?:,|;|\band then\b|\bthen\b|\band also\b|\bwhile you(?: also)?\b|\balso\b|\band\b)\s*/i

export type PlanStep =
  | { kind: 'action'; actionId: string; slots: ActionSlotValues; confidence: number }
  | { kind: typeof PLAN_ANSWER | typeof PLAN_AGENT | typeof PLAN_WEB; confidence: number }

export function buildPlanQuestions(
  actions: readonly ActionDefinition[],
  ctx: ActionContextSnapshot,
  transcript: string
): ActionQuestions {
  const state: Record<string, unknown> = {
    context: { ...ctx, selectionText: ctx.selectionText.slice(0, CONFIG.ACTIONS.MAX_STATE_SELECTION_CHARS) },
    transcript,
    parts: transcript.split(PLAN_PART_SPLIT).map((x) => x.trim()).filter(Boolean),
    ...previousTurn()
  }
  const criteria: Record<string, string> = {
    ...buildActionCriteria(actions),
    [NONE_ACTION_ID]: 'There is no such step.',
    [PLAN_ANSWER]: 'Just say something back: small talk, a fact, math, time, a definition. No clicking.',
    [PLAN_WEB]: 'Find, search, watch or play something on a website (YouTube, Google, a shop, maps), or open a specific page that needs words typed in.',
    [PLAN_AGENT]: 'Anything none of the other choices can do alone: writing and sending, filling forms, several steps across apps, a coding agent or project.'
  }
  const questions: Record<string, unknown> = {
    lane: { type: 'choice', instructions: 'Which lane should this spoken request go to.', criteria: VOICE_LANE_CRITERIA }
  }
  const prev = previousTurn().previous_turn
  const itMeans = prev ? ` If this thing says "it" or "that" instead of a name, the answer is whatever "${prev.said}" was about, never the app in front.` : ''
  for (let n = 1; n <= PLAN_STEPS; n++) {
    questions[`step${n}`] = {
      type: 'choice',
      instructions: `List the separate things the user wants done, in the order they said them (parts is a rough split of their words). What is thing number ${n}? Never repeat a thing they said once. If they corrected themselves keep only the final wish. Choose "none" if there is no thing number ${n}.`,
      criteria
    }
    for (const action of actions) {
      for (const slot of action.slots) {
        const q =
          slot.kind === 'choice'
            ? buildChoiceQuestion(action.title, action.id, ctx.frontApp, { ...slot, options: rankOptions(slot.options, transcript, PLAN_SLOT_OPTIONS, () => 0) }, transcript)
            : slot.kind === 'score'
              ? buildScoreQuestion(action.title, slot)
              : null
        if (q) questions[`s${n}__${slotQuestionKey(action.id, slot.key)}`] = { ...q, instructions: `Only about thing number ${n} the user wants done, in the order they said them, using only the words of that thing.${itMeans} ${q.instructions as string}` }
      }
    }
  }
  trimToByteBudget(questions)
  return { state, questions }
}

export function parsePlanAnswers(actions: readonly ActionDefinition[], answers: Record<string, unknown>, transcript = ''): PlanStep[] {
  const steps: PlanStep[] = []
  for (let n = 1; n <= PLAN_STEPS; n++) {
    const a = answers[`step${n}`] as ChoiceAnswer | undefined
    const choice = typeof a?.choice === 'string' ? a.choice : NONE_ACTION_ID
    const confidence = typeof a?.confidence === 'number' ? a.confidence : 0
    if (choice === NONE_ACTION_ID) break
    if (choice === PLAN_ANSWER || choice === PLAN_AGENT || choice === PLAN_WEB) {
      steps.push({ kind: choice, confidence })
      continue
    }
    const action = actions.find((x) => x.id === choice)
    if (!action) break
    const prefix = `s${n}__`
    const mine = Object.fromEntries(Object.entries(answers).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]))
    const slots = resolvePronouns(action, parseSlots(action, mine).slots, transcript)
    const step: PlanStep = { kind: 'action', actionId: action.id, slots, confidence: namesWhatWasSaid(action, slots, transcript) ? confidence : 0 }
    const last = steps[steps.length - 1]
    if (last && confidence < PLAN_REPEAT_SURE && JSON.stringify({ ...last, confidence: 0 }) === JSON.stringify({ ...step, confidence: 0 })) continue
    steps.push(step)
  }
  return steps
}

const PRONOUN = /\b(?:it|that|this|them)\b/i

function resolvePronouns(action: ActionDefinition, slots: ActionSlotValues, transcript: string): ActionSlotValues {
  const prev = previousTurn().previous_turn
  if (!prev || !PRONOUN.test(transcript)) return slots
  const said = transcript.toLowerCase()
  const before = `${prev.said} ${prev.did}`.toLowerCase()
  const out = { ...slots }
  for (const slot of action.slots) {
    if (slot.kind !== 'choice' || !slot.namesThing) continue
    const current = out[slot.key]
    if (typeof current === 'string' && (said.includes(current.toLowerCase()) || before.includes(current.toLowerCase()))) continue
    const named = slot.options.find((o) => o.value.length > 2 && !said.includes(o.value.toLowerCase()) && new RegExp(`\\b${o.value.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(before))
    if (named) out[slot.key] = named.value
  }
  return out
}

const squashWords = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)

function namesWhatWasSaid(action: ActionDefinition, slots: ActionSlotValues, transcript: string): boolean {
  if (!transcript) return true
  const said = new Set(squashWords(transcript))
  const before = previousTurn().previous_turn
  const earlier = new Set(before ? squashWords(`${before.said} ${before.did}`) : [])
  return action.slots.every((slot) => {
    const value = slots[slot.key]
    if (slot.kind !== 'choice' || !slot.namesThing || typeof value !== 'string') return true
    const words = squashWords(value)
    return words.length === 0 || words.some((w) => said.has(w) || (PRONOUN.test(transcript) && earlier.has(w)))
  })
}
