import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  audio: '',
  heard: '',
  transcribe: vi.fn(),
  settings: {} as Record<string, unknown>,
  serverReady: true
}))

vi.mock('../../store/settings', () => ({ SETTINGS: { get: () => h.settings } }))
vi.mock('../parakeet-server', () => ({ isParakeetServerReady: () => h.serverReady }))
vi.mock('../listen-recorder', () => ({ activeListenAudioPath: () => h.audio }))
vi.mock('../whisper', () => ({ transcribeDraftBuffer: h.transcribe }))

import { startSendPhraseWatch, stopSendPhraseWatch } from '../send-phrase-watch'

const RATE = 16_000
const DIR = mkdtempSync(join(tmpdir(), 'mm-send-watch-'))

function record(segments: [ms: number, amplitude: number][]): void {
  const samples = segments.flatMap(([ms, amp]) =>
    Array.from({ length: (RATE * ms) / 1000 }, (_, i) => Math.round(amp * Math.sin((2 * Math.PI * 300 * i) / RATE)))
  )
  const buf = Buffer.alloc(44 + samples.length * 2)
  samples.forEach((s, i) => buf.writeInt16LE(s, 44 + i * 2))
  writeFileSync(h.audio, buf)
}

const SPOKE_THEN_STOPPED: [number, number][] = [[1500, 8], [900, 1500], [600, 8]]
const STILL_TALKING: [number, number][] = [[1500, 8], [1500, 1500]]

const onSend = vi.fn()
const onCancel = vi.fn()
const run = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  h.audio = join(DIR, 'live.wav')
  h.serverReady = true
  h.settings = { sendPhraseAutoStop: true, whisperLang: 'en', transcriptFormats: { pressEnter: true } }
  h.transcribe.mockReset().mockImplementation(async () => h.heard)
  onSend.mockReset()
  onCancel.mockReset()
})

afterEach(() => {
  stopSendPhraseWatch()
  vi.useRealTimers()
})

afterAll(() => rmSync(DIR, { recursive: true, force: true }))

describe('stopping a dictation by voice', () => {
  it.each([
    ['fix the bug, send it here', true],
    ['fix the bug, paste it here', true],
    ['fix the bug, send it', false],
    ['fix the bug, press enter', false]
  ])('"%s" stops and sends once, staying in this app: %s', async (heard, here) => {
    h.heard = heard
    record(SPOKE_THEN_STOPPED)
    startSendPhraseWatch(onSend, onCancel)
    await run(5_000)
    expect(onSend.mock.calls).toEqual([[here]])
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('"cancel recording" cancels and never sends', async () => {
    h.heard = 'send it here, cancel recording'
    record(SPOKE_THEN_STOPPED)
    startSendPhraseWatch(onSend, onCancel)
    await run(5_000)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('while you are still talking it waits for a second look before sending', async () => {
    h.heard = 'and then send it'
    record(STILL_TALKING)
    startSendPhraseWatch(onSend, onCancel)
    await run(450)
    expect(h.transcribe).toHaveBeenCalledTimes(1)
    expect(onSend).not.toHaveBeenCalled()
    h.heard = 'and then send it to Bob tomorrow'
    await run(350)
    expect(h.transcribe).toHaveBeenCalledTimes(2)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('a pause with no phrase keeps recording', async () => {
    h.heard = 'send it to Bob tomorrow'
    record(SPOKE_THEN_STOPPED)
    startSendPhraseWatch(onSend, onCancel)
    await run(5_000)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('silence is never sent to the transcriber', async () => {
    record([[3000, 8]])
    startSendPhraseWatch(onSend, onCancel)
    await run(5_000)
    expect(h.transcribe).not.toHaveBeenCalled()
  })

  it('a transcript that lands after you stopped by hand does nothing', async () => {
    let finish = (_: string): void => {}
    h.transcribe.mockImplementation(() => new Promise<string>((r) => (finish = r)))
    record(SPOKE_THEN_STOPPED)
    startSendPhraseWatch(onSend, onCancel)
    await run(450)
    expect(h.transcribe).toHaveBeenCalledTimes(1)
    stopSendPhraseWatch()
    finish('send it here')
    await run(5_000)
    expect(onSend).not.toHaveBeenCalled()
  })

  it.each([
    ['the setting is off', { sendPhraseAutoStop: false, whisperLang: 'en' }],
    ['dictation is not in English', { sendPhraseAutoStop: true, whisperLang: 'es' }]
  ])('never listens when %s', async (_, settings) => {
    h.settings = { ...settings, transcriptFormats: { pressEnter: true } }
    h.heard = 'send it here'
    record(SPOKE_THEN_STOPPED)
    startSendPhraseWatch(onSend, onCancel)
    await run(5_000)
    expect(h.transcribe).not.toHaveBeenCalled()
  })
})
