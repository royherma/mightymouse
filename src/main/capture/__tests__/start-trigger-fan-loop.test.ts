import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ proc: null as null | { stdout: { emit: (e: string, b: Buffer) => void } }, heard: '', transcribe: vi.fn() }))

vi.mock('child_process', () => ({
  spawn: () => {
    h.proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: vi.fn() })
    return h.proc
  }
}))
vi.mock('fs', async () => ({ ...(await vi.importActual<typeof import('fs')>('fs')), existsSync: () => true }))
vi.mock('../../platform', () => ({ helpers: { resolve: () => '/fake/mic-recorder' } }))
vi.mock('../../store/settings', () => ({ SETTINGS: { get: () => ({ startPhraseEnabled: true, whisperLang: 'en' }) } }))
vi.mock('../devices', () => ({ listAvDevices: vi.fn(), resolveDeviceIndex: vi.fn() }))
vi.mock('../ensure-ffmpeg', () => ({ ensureFfmpeg: vi.fn() }))
vi.mock('../parakeet-server', () => ({ isParakeetServerReady: () => true }))
vi.mock('../sound-trigger', () => ({ loadSoundTriggerSamples: () => [], scoreSoundTrigger: vi.fn() }))
vi.mock('../whisper', () => ({ transcribeDraftBuffer: h.transcribe }))

import { setStartTriggerHandler, resumeStartTriggerWatch, stopStartTriggerWatch } from '../start-trigger-watch'

const onTrigger = vi.fn()

async function hear(ms: number, rms: number): Promise<void> {
  for (let t = 0; t < ms; t += 100) {
    const buf = Buffer.alloc(3200)
    for (let i = 0; i < 1600; i++) buf.writeInt16LE((Math.floor(i / 4) % 2 ? 1 : -1) * rms, i * 2)
    h.proc!.stdout.emit('data', buf)
    await vi.advanceTimersByTimeAsync(0)
  }
}

beforeEach(async () => {
  vi.useFakeTimers()
  h.transcribe.mockReset().mockImplementation(async () => h.heard)
  onTrigger.mockReset()
  h.heard = ''
  setStartTriggerHandler(onTrigger)
  resumeStartTriggerWatch()
  await vi.advanceTimersByTimeAsync(700)
})

afterEach(() => {
  stopStartTriggerWatch()
  vi.useRealTimers()
})

describe('a steady fan that the noise floor never catches up with', () => {
  it('a fan that switches on later is not transcribed forever', async () => {
    await hear(5_000, 12)
    await hear(60_000, 40)
    expect(h.transcribe.mock.calls.length).toBeLessThan(5)
  })

  it('a fan is not transcribed forever because the first 0.1s from the mic was silent', async () => {
    await hear(100, 0)
    await hear(60_000, 60)
    expect(h.transcribe.mock.calls.length).toBeLessThan(5)
  })
})
