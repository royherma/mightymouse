import { describe, expect, it } from 'vitest'
import {
  detectTactilePhase,
  deterministicTactileOptions,
  extractExplicitChoices,
  parseTactileSuggestions
} from '../tactile-suggest'

describe('extractExplicitChoices', () => {
  it('turns numbered options into buttons that name the option', () => {
    const choices = extractExplicitChoices(
      'Two ways to go:\n1. Patch the parser - smallest change\n2) Rewrite the lexer: slower but cleaner\nWhich one?'
    )
    expect(choices.map((c) => [c.key, c.label])).toEqual([
      ['1', 'Patch the parser'],
      ['2', 'Rewrite the lexer']
    ])
    expect(choices[1].sendText).toBe('Go with option 2: Rewrite the lexer: slower but cleaner')
  })

  it('reads lettered options and upper-cases the key', () => {
    expect(extractExplicitChoices('Option a) Keep it\nOption b) Drop it').map((c) => c.key)).toEqual(['A', 'B'])
  })

  it('a lone numbered line is not a choice', () => {
    expect(extractExplicitChoices('Done.\n1. Updated the README')).toEqual([])
    expect(extractExplicitChoices(undefined)).toEqual([])
  })

  it('stops at three buttons and ignores a repeated key', () => {
    const keys = extractExplicitChoices('1. One\n1. One again\n2. Two\n3. Three\n4. Four').map((c) => c.key)
    expect(keys).toEqual(['1', '2', '3'])
  })
})

describe('detectTactilePhase', () => {
  it('a permission prompt on screen beats a working agent', () => {
    expect(detectTactilePhase({ health: 'working', paneTail: 'Do you want to proceed?\n 1. Yes' })).toBe('permission_prompt')
  })

  it('a permission prompt that scrolled away no longer counts', () => {
    const paneTail = `Do you want to proceed?\n${'compiling module\n'.repeat(60)}`
    expect(detectTactilePhase({ health: 'working', workingMs: 1000, paneTail })).toBe('working_early')
  })

  it('a run turns long at 90 seconds', () => {
    expect(detectTactilePhase({ health: 'working', workingMs: 89_999 })).toBe('working_early')
    expect(detectTactilePhase({ health: 'working', workingMs: 90_000 })).toBe('working_long')
  })

  it.each([
    ['src/a.ts(3,1): error TS2322: nope', 'error_or_fail'],
    ['process ended with exit code 1', 'error_or_fail'],
    ['process ended with exit code 0', 'done_plan_or_research'],
    ['The parser is slow. Should I rewrite it, or leave it', 'question_waiting'],
    ['Refactored the parser and pushed.', 'done_edits'],
    ['The parser has three stages.', 'done_plan_or_research'],
    ['', 'fresh_empty']
  ])('idle agent saying %j is %s', (lastAgent, phase) => {
    expect(detectTactilePhase({ health: 'idle', lastAgent })).toBe(phase)
  })
})

describe('deterministicTactileOptions', () => {
  it('returns permission approvals for permission_prompt and defers working/done phases to smart chips', () => {
    const perm = deterministicTactileOptions({ phase: 'permission_prompt', surface: 'grid' }).primary
    expect(perm.map((o) => o.id)).toEqual(['perm-yes', 'perm-always', 'perm-no'])
    expect(perm.every((o) => o.chargeable === false)).toBe(true)
    expect(deterministicTactileOptions({ phase: 'working_long', surface: 'grid' }).primary).toEqual([])
    expect(deterministicTactileOptions({ phase: 'done_edits', surface: 'grid' }).primary).toEqual([])
  })
})

describe('parseTactileSuggestions', () => {
  const card = (over: object = {}): object => ({ emoji: '🔧', label: 'Fix parser', sendText: 'Fix parser.ts', chargeable: false, ...over })

  it('reads the array out from behind thinking and prose', () => {
    const raw = `<think>maybe [{"label":"Wrong","sendText":"wrong"}]</think>Here you go:\n${JSON.stringify([card()])}`
    expect(parseTactileSuggestions(raw)).toEqual([
      { id: 'ai-0', label: 'Fix parser', emoji: '🔧', sendText: 'Fix parser.ts', chargeable: false }
    ])
  })

  it('drops an over-long instruction instead of sending half of it', () => {
    expect(parseTactileSuggestions(JSON.stringify([card({ sendText: 'x'.repeat(221) })]))).toEqual([])
    expect(parseTactileSuggestions(JSON.stringify([card({ sendText: 'x'.repeat(220) })]))).toHaveLength(1)
  })

  it('skips junk and duplicate labels, and keeps at most three', () => {
    const raw = JSON.stringify([null, 'x', [], card({ label: '' }), card(), card({ label: 'fix PARSER' }), card({ label: 'B' }), card({ label: 'C' }), card({ label: 'D' })])
    expect(parseTactileSuggestions(raw).map((s) => s.label)).toEqual(['Fix parser', 'B', 'C'])
  })

  it('a word where the emoji belongs is dropped, not shown', () => {
    expect(parseTactileSuggestions(JSON.stringify([card({ emoji: 'wrench' })]))[0].emoji).toBeUndefined()
  })

  it('returns nothing for a refusal', () => {
    expect(parseTactileSuggestions('Sorry, I cannot help with that.')).toEqual([])
  })
})
