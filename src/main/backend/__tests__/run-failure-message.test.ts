import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ exit: 0, stdErr: '', shown: [] as string[] }))

vi.mock('electron', () => ({ screen: {}, app: { getPath: () => '/tmp' } }))
vi.mock('../runner', () => ({
  runBackend: (o: { onDone: (...a: unknown[]) => void }) => o.onDone(null, h.exit, '', h.stdErr, 1, '', ''),
  resolveRunModel: () => 'm',
  summarizeSteps: () => '',
  EXIT_TIMEOUT: -3,
  EXIT_STOPPED: -4
}))
vi.mock('../../platform', () => ({
  captureContext: vi.fn(), pasteText: vi.fn(), pasteTextToApp: vi.fn(), input: {}, shell: { env: () => ({}) },
  resolveClaude: vi.fn(), resolveCodex: vi.fn(), resolveOpencode: vi.fn(), resolveGemini: vi.fn(), resolveBinary: () => null, clearBinaryCache: vi.fn()
}))
vi.mock('../audio-transcribe', () => ({ transcribeAttachments: vi.fn() }))
vi.mock('../prompts', () => ({ buildRewritePrompts: () => ({ systemPrompt: '', userPrompt: '' }), buildActPrompts: vi.fn() }))
vi.mock('../../phone-remote/server', () => ({ isPhoneRun: () => false, sendToPhone: vi.fn() }))
vi.mock('../../phone-remote/local-input-watch', () => ({ noteAppGeneratedInput: vi.fn() }))
vi.mock('../../estimator/duration-estimator', () => ({ estimateDuration: () => null }))
vi.mock('../../analytics', () => ({ track: vi.fn(), trackError: vi.fn() }))
vi.mock('../../store/history', () => ({ HISTORY: { append: vi.fn() }, historyTimestamp: () => '', failDetail: () => '' }))
vi.mock('../../store/run-folder', () => ({ createRunFolder: () => null }))
vi.mock('../../store/unread', () => ({ UNREAD: { mark: vi.fn() } }))
vi.mock('../../store/events', () => ({ EVENTS: { append: vi.fn() } }))
vi.mock('../../store/mighty', () => ({ MIGHTY: { startTurn: () => 's1', resolveTurn: vi.fn() } }))
vi.mock('../../mighty/broadcast', () => ({ broadcastMightyTurnAppended: vi.fn() }))
vi.mock('../../hud-window', () => ({
  startHud: vi.fn(), updateHud: vi.fn(), doneHud: vi.fn(), runningHud: vi.fn(), failHud: (_id: string, msg: string) => h.shown.push(msg)
}))
vi.mock('../../activity', () => ({ setActivity: vi.fn() }))
vi.mock('../../transcript-window', () => ({ pushTranscriptEvent: vi.fn() }))
vi.mock('../../panel-window', () => ({ closePanelWindow: vi.fn(), sendToPanelRenderer: vi.fn(), isPanelVisible: () => false }))
vi.mock('../../cursor-window', () => ({ flyCursorTo: vi.fn() }))
vi.mock('../../capture/find-on-screen', () => ({ findOnScreen: vi.fn() }))
vi.mock('../../store/prefs', () => ({ PREFS: new Proxy({}, { get: () => () => false }) }))
vi.mock('../../activation-checklist', () => ({ trackChecklistStep: vi.fn() }))
vi.mock('../../highlight-window', () => ({ flashHighlightBox: vi.fn() }))

import { runHudRun, type HudRunOptions } from '../hud-run'

function failed(backend: string, exit: number, stdErr = ''): string {
  h.exit = exit
  h.stdErr = stdErr
  runHudRun({
    runId: 'r1', historyRunId: 'r1', mode: 'ask', instruction: 'hi', selection: '', selFile: '', ctxData: null, finderFiles: [],
    conversationHistory: [], sessionTitle: '', actionExtra: null, memoryBlob: '', backend, source: 'panel', triggerApp: '', target: 'hud'
  } as HudRunOptions)
  expect(h.shown).toHaveLength(1)
  return h.shown[0]
}

beforeEach(() => void (h.shown = []))

describe('a failed answer says what went wrong in words, not "failed (exit N)"', () => {
  it.each([
    ['mightymouse', 401, /sign in/i],
    ['mightymouse', 413, /too much text/i],
    ['mightymouse', 429, /rate limited/i],
    ['mightymouse', 502, /temporarily unavailable/i],
    ['mlx', -1, /check your connection/i]
  ])('%s, %i', (backend, exit, said) => {
    const shown = failed(backend, exit)
    expect(shown).toMatch(said)
    expect(shown).not.toMatch(/exit/)
  })

  it('a command-line agent that just crashed is not blamed on the connection', () => {
    expect(failed('claude', 1, 'segfault')).toBe('claude failed (exit 1)')
  })

  it('a missing command-line agent still says how to fix it', () => {
    const fix = 'claude CLI not found. Install it or set its path in Settings.'
    expect(failed('claude', -1, fix)).toBe(fix)
  })

  it.each([
    ['mlx', 'No Rapid-MLX model selected. Serve one and pick it in Settings.'],
    ['local', 'No local model selected. Pick one pulled in Ollama from Settings.'],
    ['openrouter', 'No OpenRouter key saved. Paste one in Settings → AI Model.']
  ])('%s that was never set up says how to fix it, not to check the connection', (backend, fix) => {
    expect(failed(backend, -1, fix)).toBe(fix)
  })
})
