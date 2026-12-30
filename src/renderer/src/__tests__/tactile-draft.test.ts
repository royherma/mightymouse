import { describe, expect, it } from 'vitest'
import { buildChargeSuffix, extractTerminalDraft } from '../tactile-draft'

describe('extractTerminalDraft', () => {
  it('extracts a single-line Antigravity prompt draft', () => {
    const screen = [
      '──────────────────────────────────────────────────────────',
      '> /Users/roy/.cache/clipaste/shot.png make this pop',
      '──────────────────────────────────────────────────────────',
      '● Agent(self: Batch 5) · Gemini Neon',
      'esc to cancel                              auto · Gemini Neon'
    ].join('\n')
    expect(extractTerminalDraft(screen)).toBe('/Users/roy/.cache/clipaste/shot.png make this pop')
  })

  it('extracts Antigravity draft when a second status box rule sits below it', () => {
    const screen = [
      '▸ queued message above (alt+m to send immediately)',
      '──────────────────────────────────────────────────────────',
      '> asdasdasdasd',
      '──────────────────────────────────────────────────────────',
      '● Agent(self: Batch 6) · Gemini Neon · Working · 2s',
      '──────────────────────────────────────────────────────────',
      'Press up to edit queued messages           auto · Gemini Neon'
    ].join('\n')
    expect(extractTerminalDraft(screen)).toBe('asdasdasdasd')
  })

  it('extracts a multi-line Claude Code draft between composer rules', () => {
    const screen = [
      'Previous agent reply.',
      '──────────────────────────────────────────────────────────',
      '❯ refactor the sidebar layout',
      '  and keep keyboard nav intact',
      '──────────────────────────────────────────────────────────',
      '⏵⏵ bypass permissions on'
    ].join('\n')
    expect(extractTerminalDraft(screen)).toBe('refactor the sidebar layout\n  and keep keyboard nav intact')
  })

  it('extracts a borderless Codex draft', () => {
    const screen = [
      '■ Done with the last edit.',
      '',
      '› turn this into a 1-click flow',
      '',
      '  gpt-5.4 · 80% left · ~/Desktop/repo'
    ].join('\n')
    expect(extractTerminalDraft(screen)).toBe('turn this into a 1-click flow')
  })

  it('returns null for empty prompts', () => {
    const screen = [
      '──────────────────────────────────────────────────────────',
      '> ',
      '──────────────────────────────────────────────────────────',
      'esc to cancel'
    ].join('\n')
    expect(extractTerminalDraft(screen)).toBeNull()
  })

  it('ignores dim or grey placeholder ghost text', () => {
    const dimScreen = [
      '──────────────────────────────────────────────────────────',
      '❯ \x1b[2mTry "fix typecheck errors"\x1b[0m',
      '──────────────────────────────────────────────────────────'
    ].join('\n')
    expect(extractTerminalDraft(dimScreen)).toBeNull()

    const greyScreen = [
      '› \x1b[90mAsk Codex to do anything\x1b[0m',
      '',
      '  gpt-5.4 · 80% left'
    ].join('\n')
    expect(extractTerminalDraft(greyScreen)).toBeNull()
  })

  it('ignores interactive picker menus', () => {
    const codexPicker = [
      '  Hooks need review',
      '› 1. Review hooks',
      '  2. Trust all and continue',
      '',
      '  enter confirm · esc skip'
    ].join('\n')
    expect(extractTerminalDraft(codexPicker)).toBeNull()

    const claudePicker = [
      '  Do you want to proceed?',
      ' ❯ Looks good — save it',
      '   Discard and exit',
      '',
      ' Enter to confirm · Esc to cancel'
    ].join('\n')
    expect(extractTerminalDraft(claudePicker)).toBeNull()
  })
})

describe('buildChargeSuffix', () => {
  it('combines steer suffix and charge tier', () => {
    const res = buildChargeSuffix(2, { suffix: 'Keep it minimal.' })
    expect(res.tag).toBe('100x')
    expect(res.suffix).toContain('Keep it minimal.')
    expect(res.suffix).toContain('100x better')
  })

  it('returns empty suffix on tap with no steer', () => {
    expect(buildChargeSuffix(0)).toEqual({ suffix: '', tag: '' })
  })
})
