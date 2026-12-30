import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { formatRecency } from '../../../shared/navigator-targets'
import { clearTactileDraft, extractTerminalDraft, getTactileDraft, setTactileDraft } from '../tactile-draft'
import { useTactileCommand, type TactileCommandState } from '../tactile-mode'

const RULE = '─'.repeat(60)
const PERMISSION = [
  '❯ fix the header',
  '',
  '⏺ Writing current date to when.txt',
  RULE,
  ' Bash command',
  ' Write current date to when.txt and show it',
  '╌'.repeat(20),
  ' date > when.txt && cat when.txt',
  '╌'.repeat(20),
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. Yes, and always allow access to /private/tmp/repro from this project',
  '   3. No',
  '',
  ' Esc to cancel · Tab to amend'
].join('\n')

afterEach(() => {
  clearTactileDraft('proj')
  clearTactileDraft('s-1')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('tactile draft safety', () => {
  it('a permission question under an already sent message is not an unsent draft', () => {
    expect(extractTerminalDraft(PERMISSION)).toBeNull()
  })

  it('tapping the overlay on that screen does not press Enter on "1. Yes"', async () => {
    vi.useFakeTimers()
    const keys = vi.fn<(ref: string, steps: unknown[]) => Promise<boolean>>(async () => true)
    vi.stubGlobal('window', { api: { agentRelaySessionReply: async () => ({ ok: true }), agentRelaySessionKeys: keys }, setTimeout })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const draft = extractTerminalDraft(PERMISSION)
    setTactileDraft('s-1', draft ? { text: draft, source: 'terminal' } : null)
    const session = { label: 'proj', sessionId: 's-1', since: 1 } as AgentRelaySessionInfo
    let state: TactileCommandState | undefined
    const Probe = (): null => {
      state = useTactileCommand({ enabled: true, setEnabled: () => {}, shown: [session], cols: 1, paneKey: (s) => s.sessionId!, needsYou: () => true, onZoom: () => {} })
      return null
    }
    renderToStaticMarkup(<Probe />)
    if (state!.visibleOptions[0]) state!.startCharge(0, state!.visibleOptions[0])
    state!.releaseCharge()
    await vi.runAllTimersAsync()
    expect(keys.mock.calls.flatMap(([, steps]) => steps)).not.toContainEqual({ key: 'Enter' })
  })

  it('an already sent message is not a draft while the composer is in ! shell mode', () => {
    const screen = ['❯ fix the header', '', '⏺ Done.', '', RULE, '! ls -la', RULE, '  ! for bash mode'].join('\n')
    expect(extractTerminalDraft(screen)).toBeNull()
  })

  it('a prompt from the transcript is not a draft when a rule sits above it and a question is open', () => {
    expect(extractTerminalDraft([RULE, PERMISSION].join('\n'))).toBeNull()
  })

  it('reads a draft whose top border carries the session name', () => {
    const screen = ['⏺ Done.', `${RULE} dev-23 ──`, '❯ first line', '', '  second line', RULE, '  ⏵⏵ bypass permissions on'].join('\n')
    expect(extractTerminalDraft(screen)).toBe('first line\n\n  second line')
  })

  it('a quoted line inside a multi-line draft does not cut off the first line', () => {
    const screen = [RULE, '❯ reply to this comment', '  > looks wrong', '  and fix it', RULE].join('\n')
    expect(extractTerminalDraft(screen)).toContain('reply to this comment')
  })

  it('a session with its own id does not show the draft of another session sharing its label', () => {
    setTactileDraft('proj', { text: 'drop the table', source: 'composer' })
    expect(getTactileDraft({ label: 'proj', sessionId: 's-2' } as AgentRelaySessionInfo)).toBeNull()
  })

  it('Monday morning is not "Yesterday" on Wednesday morning', () => {
    const monday = new Date(2026, 11, 28, 9).getTime()
    const wednesday = new Date(2026, 11, 30, 8).getTime()
    expect(formatRecency(monday, wednesday)).not.toBe('Yesterday')
  })
})
