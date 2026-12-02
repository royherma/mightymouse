import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { parseStartupPrompt } from '../picker-keys'
import { screenError } from '../../../shared/session-steps'

const screen = (name: string, ansi = true): string =>
  readFileSync(join(__dirname, 'agent-screens', `${name}${ansi ? '.ansi' : ''}.txt`), 'utf8')
const lines = (name: string): string[] => screen(name).split('\n').map((l) => l.replace(/\s+$/g, ''))

const MENUS: { sample: string; question?: string; options: string[]; selected: number }[] = [
  {
    sample: 'opencode-question',
    question: 'Which colour do you want?',
    options: ['A) Red', 'B) Green', 'C) Blue', 'Type your own answer'],
    selected: 0
  },
  {
    sample: 'opencode-question-moved',
    question: 'Which colour do you want?',
    options: ['A) Red', 'B) Green', 'C) Blue', 'Type your own answer'],
    selected: 2
  },
  {
    sample: 'codex-update-menu',
    options: ['Update now (runs `npm install -g @openai/codex`)', 'Skip', 'Skip until next version'],
    selected: 0
  },
  {
    sample: 'codex-update-menu-moved',
    options: ['Update now (runs `npm install -g @openai/codex`)', 'Skip', 'Skip until next version'],
    selected: 1
  },
  {
    sample: 'codex-hooks-menu',
    options: ['Review hooks', 'Trust all and continue', "Continue without trusting (hooks won't run)"],
    selected: 0
  },
  {
    sample: 'codex-error-bad-model',
    options: [
      'Switch to gpt-6-luna Fast and affordable model for easier tasks.',
      'Keep current model',
      'Keep current model (never show again) Hide future rate limit reminders about switching models'
    ],
    selected: 0
  }
]

const ERRORS: { sample: string; says: string[] }[] = [
  {
    sample: 'cursor-error-out-of-credits',
    says: ['DeepSeek V4.1 Flash 1017 is not included in your weekly usage', 'Buy credits or switch to a Grok model to continue.']
  },
  { sample: 'opencode-error-key-expired', says: ['This API key has expired.'] },
  { sample: 'codex-error-bad-model', says: ["The 'no-such-model-x' model is not supported when using Codex with a ChatGPT account."] }
]

describe('real agent screens', () => {
  it.each(MENUS)('$sample turns into the right buttons', ({ sample, question, options, selected }) => {
    const prompt = parseStartupPrompt(lines(sample))
    expect(prompt?.options.map((o) => o.replace(/\s+/g, ' '))).toEqual(options)
    expect(prompt?.selected).toBe(selected)
    if (question) expect(prompt?.question).toBe(question)
  })

  it.each(ERRORS)('$sample shows its error text', ({ sample, says }) => {
    const error = screenError(screen(sample, false))
    for (const text of says) expect(error).toContain(text)
  })

  it.todo('cursor question menu: not captured, this Cursor account is out of credits so it cannot ask')
  it.todo('codex out-of-credits screen: not captured, only the under-5%-left warning exists')
  it.todo('opencode out-of-credits screen: not captured, its own key is expired instead')

  it('a screen with no error shows none', () => {
    expect(screenError(screen('codex-update-menu', false))).toBeUndefined()
  })
})
