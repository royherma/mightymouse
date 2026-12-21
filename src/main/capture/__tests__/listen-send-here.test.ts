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
  front: '',
  switchDuringTranscribe: '',
  activateWorks: true,
  steps: [] as string[],
  settings: {} as Record<string, unknown>,
  writeText: vi.fn(),
  pasteText: vi.fn(async (text: string) => void h.steps.push(`paste ${text} -> ${h.front}`)),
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
    if (h.switchDuringTranscribe) h.front = h.switchDuringTranscribe
    const dir = mkdtempSync(join(tmpdir(), 'listen-here-'))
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
vi.mock('../../platform', () => ({
  pasteText: h.pasteText,
  context: {
    userFacingFrontmostBundleId: () => h.front,
    activateApp: async (id: string) => {
      if (h.activateWorks) h.front = id
      h.steps.push(`focus ${id}`)
      return h.activateWorks
    }
  }
}))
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
vi.mock('../../store/settings', () => ({ SETTINGS: { get: () => h.settings, listenMaxMin: () => h.maxMin } }))
vi.mock('../../voice-routing/offer', () => ({ heldTranscript: () => '', offerVoiceRoute: h.offerVoiceRoute }))
vi.mock('../../actions/decide-transport', () => ({ warmJev: h.noop }))
vi.mock('../../actions/engine', () => ({ prewarmActions: h.noop }))
vi.mock('../../voice-routing/deliver', () => ({ submitFrontmost: async () => void h.steps.push(`enter -> ${h.front}`) }))
vi.mock('../../activity', () => ({ setActivity: h.noop }))
vi.mock('../../analytics', () => ({ track: h.noop }))
vi.mock('../../activation-checklist', () => ({ trackChecklistStep: h.noop }))

import { navigatorCaptureAction } from '../index'


const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0)
}

async function dictate(transcript: string): Promise<string[]> {
  h.transcript = transcript
  navigatorCaptureAction('listen')
  await settle()
  await vi.advanceTimersByTimeAsync(60_000)
  navigatorCaptureAction('listen')
  await settle()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(h.pasteText).toHaveBeenCalled()
  return h.steps
}

let clock = Date.parse('2026-12-05T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  clock += 24 * 60 * 60_000
  vi.setSystemTime(clock)
  h.steps.length = 0
  h.pasteText.mockClear()
  h.listening = false
  h.front = 'notes'
  h.switchDuringTranscribe = ''
  h.activateWorks = true
  h.settings = { whisperLang: 'en', transcriptFormats: { pressEnter: true } }
})

afterEach(() => vi.useRealTimers())

describe('"send it here" goes to the app you were in when you stopped talking', () => {
  it('comes back to that app to paste and send, then returns you to where you went', async () => {
    h.switchDuringTranscribe = 'slack'
    expect(await dictate('Fix the login bug, send it here.')).toEqual([
      'focus notes',
      'paste Fix the login bug -> notes',
      'enter -> notes',
      'focus slack'
    ])
  })

  it('moves no windows when you stayed put', async () => {
    expect(await dictate('Fix the login bug, send it here.')).toEqual([
      'paste Fix the login bug -> notes',
      'enter -> notes'
    ])
  })

  it('plain "send it" follows you to the app you are in now', async () => {
    h.switchDuringTranscribe = 'slack'
    expect(await dictate('Fix the login bug, send it.')).toEqual([
      'paste Fix the login bug -> slack',
      'enter -> slack'
    ])
  })

  it('with the setting off the words are pasted as spoken and Enter is never pressed', async () => {
    h.settings = { whisperLang: 'en' }
    expect(await dictate('Fix the login bug and send it here')).toEqual([
      'paste Fix the login bug and send it here -> notes'
    ])
  })
})
