import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ mode: 'off' }))
vi.mock('../../store/prefs', () => ({
  PREFS: new Proxy({} as Record<string, unknown>, {
    get: (_t, name) =>
      name === 'getVoiceRoutingMode' ? () => h.mode : name === 'setVoiceRoutingMode' ? (m: string) => void (h.mode = m) : () => ''
  })
}))
vi.mock('../../companion-window', () => ({ sendCompanionStageEvent: vi.fn(), sendToCompanion: vi.fn(), isCompanionMicPaused: () => false }))
vi.mock('../../actions/engine', () => ({
  takeVoiceLane: () => null, planVoiceTurn: async () => null, proposeActions: async () => null, runProposal: vi.fn(), expireProposals: vi.fn(), primeActions: vi.fn()
}))
vi.mock('../../actions/decide-transport', () => ({ warmJev: vi.fn(), takeJevInputTokens: () => 0 }))
vi.mock('../../actions/capabilities/system', () => ({ quickOpenApp: async () => null, SCREEN_ACTION_ID: 'system.screen' }))
vi.mock('../../sound-window', () => ({ playSound: vi.fn() }))
vi.mock('../../hideout', () => ({
  runHideoutClause: () => null, isHideoutOpen: () => false, isHideoutPaused: () => false, recordHideoutTurn: vi.fn(), runHideoutTurn: async () => null, setHideoutWords: vi.fn(), showHideoutTurn: vi.fn()
}))
vi.mock('../../audio/tts', () => ({ speak: async () => ({ audio: null, mimeType: '' }), warmVoice: () => {}, resolvedTtsProvider: () => '' }))
vi.mock('../../talk/talk-turn', () => ({ recordTalkTurn: vi.fn(), runTalk: vi.fn() }))
vi.mock('../../companion-orchestrator', () => ({ runCompanionAskTurn: vi.fn(), speakCompanionReply: vi.fn(), abortCompanionTurn: vi.fn() }))
vi.mock('../segmented-listen', () => ({ transcribeSegment: vi.fn() }))

import { runLiveTurnFromText } from '../live-listen'

beforeEach(() => void (h.mode = 'off'))

describe('turning auto-send off by voice puts back the mode you had before', () => {
  it.each(['off', 'hover', 'always'])('%s', async (before) => {
    h.mode = before
    expect((await runLiveTurnFromText('turn on auto-send')).ok).toBe(true)
    expect(h.mode).toBe('waterfall')
    await runLiveTurnFromText('turn off auto send.')
    expect(h.mode).toBe(before)
  })

  it('saying "turn on" twice does not lose it', async () => {
    h.mode = 'always'
    await runLiveTurnFromText('turn on auto-send')
    await runLiveTurnFromText('turn on auto-send')
    await runLiveTurnFromText('turn off auto-send')
    expect(h.mode).toBe('always')
  })
})
