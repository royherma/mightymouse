import { describe, expect, it } from 'vitest'
import { buildChargeSuffix, extractTerminalDraft } from '../tactile-draft'
import { applyChargeIntensity, DEFAULT_STEER_ZONES } from '../tactile-mode'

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
  it('scales Faster steer without appending contradictory 100x better text', () => {
    const res = buildChargeSuffix(2, {
      label: 'Faster',
      suffix: 'Keep it minimal and fast: ship the smallest working cut first.'
    })
    expect(res.tag).toBe('100x')
    expect(res.suffix).toContain('100x faster')
    expect(res.suffix).toContain('Keep it minimal and fast')
    expect(res.suffix).not.toContain('100x better')
  })

  it('scales Ambitious and custom steers cleanly', () => {
    const amb = buildChargeSuffix(3, { label: 'Ambitious', suffix: 'Rethink from first principles.' })
    expect(amb.tag).toBe('1000x')
    expect(amb.suffix).toContain('1000x more ambitious')
    expect(amb.suffix).not.toContain('1000x better')

    const custom = buildChargeSuffix(2, { label: 'Simpler', suffix: 'Delete half the layers.' })
    expect(custom.suffix).toBe('Make it 100x simpler - Delete half the layers.')
  })

  it('uses neutral 100x better when no steer or Better steer is chosen', () => {
    expect(buildChargeSuffix(2).suffix).toContain('Make it 100x better')
    expect(buildChargeSuffix(2, { label: 'Better', suffix: 'Make it cleaner.' }).suffix).toContain(
      'Make it 100x better'
    )
  })

  it('returns empty suffix on tap with no steer', () => {
    expect(buildChargeSuffix(0)).toEqual({ suffix: '', tag: '' })
  })
})

describe('applyChargeIntensity (all use cases)', () => {
  const [faster, better, ambitious] = DEFAULT_STEER_ZONES
  const plainOpt = { id: 'ai-1', label: 'Fix bug', sendText: 'Fix the hover bug.' }
  const escOpt = {
    id: 'ai-2',
    label: 'Fix bug',
    sendText: 'Fix the hover bug.',
    escalations: [
      'Fix the hover bug thoroughly.',
      'Fix the hover bug 100x better.',
      'Fix the hover bug 1000x better.'
    ] as [string, string, string]
  }

  it('keeps plain option untouched on tap', () => {
    expect(applyChargeIntensity(plainOpt, 0)).toEqual({ text: 'Fix the hover bug.', tag: '' })
    expect(applyChargeIntensity(escOpt, 0)).toEqual({ text: 'Fix the hover bug.', tag: '' })
  })

  it('applies Faster steer at 10x/100x/1000x without 100x better clash on both plain and escalated options', () => {
    for (const opt of [plainOpt, escOpt]) {
      const r1 = applyChargeIntensity(opt, 1, faster)
      expect(r1.tag).toBe('10x')
      expect(r1.text).toContain('Fix the hover bug.')
      expect(r1.text).toContain('10x faster')
      expect(r1.text).not.toContain('better')

      const r2 = applyChargeIntensity(opt, 2, faster)
      expect(r2.tag).toBe('100x')
      expect(r2.text).toContain('100x faster')
      expect(r2.text).not.toContain('100x better')

      const r3 = applyChargeIntensity(opt, 3, faster)
      expect(r3.tag).toBe('1000x')
      expect(r3.text).toContain('1000x faster')
      expect(r3.text).not.toContain('1000x better')
    }
  })

  it('uses AI escalations for neutral and Better steer, and Ambitious/custom steer when selected', () => {
    expect(applyChargeIntensity(escOpt, 2)).toEqual({ text: 'Fix the hover bug 100x better.', tag: '100x' })
    expect(applyChargeIntensity(escOpt, 2, better)).toEqual({
      text: 'Fix the hover bug 100x better.',
      tag: '100x'
    })

    const amb = applyChargeIntensity(escOpt, 3, ambitious)
    expect(amb.tag).toBe('1000x')
    expect(amb.text).toContain('Fix the hover bug.')
    expect(amb.text).toContain('1000x more ambitious')
    expect(amb.text).not.toContain('1000x better')

    const custom = applyChargeIntensity(escOpt, 2, { emoji: '🧼', label: 'Simpler', suffix: 'Cut half the code.' })
    expect(custom).toEqual({
      text: 'Fix the hover bug. Make it 100x simpler - Cut half the code.',
      tag: '100x'
    })
  })
})
