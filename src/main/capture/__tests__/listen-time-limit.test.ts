import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  noop: (): void => {},
  maxMin: 0,
  autoPaste: true,
  listening: false,
  transcript: '',
  writeText: vi.fn(),
  pasteText: vi.fn(async () => {}),
  offerVoiceRoute: vi.fn(async () => false),
  warnHudCap: vi.fn(),
  events: [] as Record<string, unknown>[]
}))

vi.mock('electron', () => ({ clipboard: { writeText: h.writeText, writeImage: h.noop }, nativeImage: { createFromPath: h.noop } }))
vi.mock('../../store/paths', () => ({ PATHS: {} }))
vi.mock('../../settings-window', () => ({ showSettingsWindow: h.noop }))
vi.mock('../capture-hotkey', () => ({ startCaptureHotkey: h.noop, stopCaptureHotkey: h.noop, isCaptureHotkeyAvailable: () => false }))
vi.mock('../screenshot', () => ({ fireScreenshot: vi.fn() }))
vi.mock('../screen-permission', () => ({
  ensureScreenPermission: async () => true,
  openScreenPermissionFix: h.noop,
  ensureMicPermission: async () => true,
  SCREEN_ACTION: { screenshot: 'screenshot', recording: 'recording' },
  MIC_ACTION: { listen: 'listen', recording: 'recording' }
}))
vi.mock('../recorder', () => ({ startSession: vi.fn(), stopSession: vi.fn(), cancelSession: vi.fn(), detachSession: h.noop, isRecording: () => false, hasVideoFailed: () => false }))
vi.mock('../listen-recorder', () => ({
  startListen: async () => {
    h.listening = true
  },
  stopListen: async () => {
    h.listening = false
    const dir = mkdtempSync(join(tmpdir(), 'listen-cap-'))
    const transcriptPath = join(dir, 'transcript.txt')
    writeFileSync(transcriptPath, h.transcript)
    return { transcriptPath, folder: dir, durationS: 600, wordCount: h.transcript.split(' ').length, transcriptPreview: h.transcript }
  },
  cancelListen: vi.fn(),
  detachListen: h.noop,
  isListening: () => h.listening
}))
vi.mock('../hands-free', () => ({ startHandsFree: vi.fn(), stopHandsFree: vi.fn(), isHandsFreeActive: () => false, handsFreeHudId: () => null }))
vi.mock('../smart-dictation', () => ({ runSmartDictation: vi.fn() }))
vi.mock('../capture-actions', () => ({ logCapture: () => ({ folder: '/tmp/x' }) }))
vi.mock('../../platform', () => ({ pasteText: h.pasteText, context: { userFacingFrontmostBundleId: () => '' } }))
vi.mock('../../first-run-window', () => ({ sendToFirstRunRenderer: h.noop }))
vi.mock('../../hud-window', () => ({
  startHud: h.noop, updateHud: h.noop, doneHud: h.noop, failHud: h.noop, dismissHud: h.noop, armHudCancel: h.noop,
  updateHudHoldProgress: h.noop, morphHud: h.noop, widenHud: h.noop, narrowHud: h.noop, markHudRouteNext: h.noop,
  markHudSubmitNext: h.noop, warnHudCap: h.warnHudCap, warmHud: h.noop
}))
vi.mock('../../store/events', () => ({ EVENTS: { append: (e: Record<string, unknown>) => h.events.push(e) } }))
vi.mock('../../store/speech', () => ({ SPEECH: { append: h.noop } }))
vi.mock('../../store/prefs', () => ({
  PREFS: { getCaptureHud: () => true, getListenAutoPaste: () => h.autoPaste, getTranscribeSucceeded: () => true, setTranscribeSucceeded: h.noop }
}))
vi.mock('../../store/settings', () => ({ SETTINGS: { get: () => ({}), listenMaxMin: () => h.maxMin } }))
vi.mock('../../voice-routing/offer', () => ({ heldTranscript: () => '', offerVoiceRoute: h.offerVoiceRoute }))
vi.mock('../../actions/decide-transport', () => ({ warmJev: h.noop }))
vi.mock('../../actions/engine', () => ({ prewarmActions: h.noop }))
vi.mock('../../voice-routing/deliver', () => ({ submitFrontmost: vi.fn() }))
vi.mock('../../activity', () => ({ setActivity: h.noop }))
vi.mock('../../analytics', () => ({ track: h.noop }))
vi.mock('../../activation-checklist', () => ({ trackChecklistStep: h.noop }))

import { CONFIG } from '../../../shared/config'
import { keepListening, navigatorCaptureAction } from '../index'

const MIN = 60_000
let clock = Date.parse('2026-12-05T12:00:00Z')
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0)
}
const started = async (): Promise<string> => {
  navigatorCaptureAction('listen')
  await settle()
  return h.events.find((e) => e.event === 'listen_start')!.run_id as string
}

beforeEach(async () => {
  vi.useFakeTimers()
  clock += 24 * 60 * MIN
  vi.setSystemTime(clock)
  h.events.length = 0
  h.listening = false
  h.transcript = 'the dog barked and someone talked about lunch'
  h.autoPaste = true
  h.writeText.mockClear()
  h.pasteText.mockClear()
  h.offerVoiceRoute.mockClear()
  h.warnHudCap.mockClear()
})

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(2000)
  vi.useRealTimers()
})

describe('voice typing time limit', () => {
  it('at the limit the card asks, and with no click it stops, copies the words and never pastes', async () => {
    h.maxMin = 5
    const runId = await started()
    await vi.advanceTimersByTimeAsync(5 * MIN - 1)
    expect(h.warnHudCap).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.warnHudCap).toHaveBeenCalledWith(runId, CONFIG.LISTEN_CAP_GRACE_S)
    await vi.advanceTimersByTimeAsync(CONFIG.LISTEN_CAP_GRACE_S * 1000)
    await settle()
    expect(h.events.find((e) => e.event === 'listen_stop')).toMatchObject({ run_id: runId, cap_hit: true })
    expect(h.writeText).toHaveBeenCalledWith(h.transcript)
    expect(h.pasteText).not.toHaveBeenCalled()
    expect(h.offerVoiceRoute).not.toHaveBeenCalled()
  })

  it('"Keep going" restarts the full limit instead of stopping', async () => {
    h.maxMin = 5
    const runId = await started()
    await vi.advanceTimersByTimeAsync(5 * MIN + 10_000)
    keepListening(runId)
    expect(h.warnHudCap).toHaveBeenLastCalledWith(runId, null)
    await vi.advanceTimersByTimeAsync(CONFIG.LISTEN_CAP_GRACE_S * 1000)
    await settle()
    expect(h.events.some((e) => e.event === 'listen_stop')).toBe(false)
    await vi.advanceTimersByTimeAsync(5 * MIN - CONFIG.LISTEN_CAP_GRACE_S * 1000)
    expect(h.warnHudCap).toHaveBeenLastCalledWith(runId, CONFIG.LISTEN_CAP_GRACE_S)
    navigatorCaptureAction('listen')
    await settle()
  })

  it('a session the user stops themselves still pastes as normal, and the next one is not marked capped', async () => {
    h.maxMin = 5
    await started()
    await vi.advanceTimersByTimeAsync(MIN)
    navigatorCaptureAction('listen')
    await settle()
    expect(h.events.find((e) => e.event === 'listen_stop')).toMatchObject({ cap_hit: false })
    expect(h.pasteText).toHaveBeenCalledWith(h.transcript)
  })

  it('"Never" (0) means no warning even after hours', async () => {
    h.maxMin = 0
    await started()
    await vi.advanceTimersByTimeAsync(5 * 60 * MIN)
    expect(h.warnHudCap).not.toHaveBeenCalled()
    expect(h.events.some((e) => e.event === 'listen_stop')).toBe(false)
    navigatorCaptureAction('listen')
    await settle()
  })
})
