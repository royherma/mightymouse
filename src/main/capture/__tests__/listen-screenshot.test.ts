import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  root: '',
  incognito: false,
  screenshotPref: true,
  sensitive: false,
  shots: [] as string[],
  contextCalls: 0,
  releaseShot: null as (() => void) | null,
  holdShot: false
}))

vi.mock('../../store/paths', () => ({
  PATHS: {
    get CAPTURES() {
      return join(h.root, 'captures')
    },
    get TMP() {
      return join(h.root, 'tmp')
    }
  }
}))
vi.mock('../../store/settings', () => ({ SETTINGS: { get: () => ({ audioDevice: '' }) } }))
vi.mock('../../store/prefs', () => ({
  PREFS: {
    getUseNativeMic: () => true,
    getIncognito: () => h.incognito,
    getListenScreenshot: () => h.screenshotPref
  }
}))
vi.mock('../../platform', () => ({
  captureContext: async () => {
    h.contextCalls++
    return { frontApp: 'Google Chrome', windowTitle: 'Bank' }
  },
  captureScreenshot: async () => {
    if (h.holdShot) await new Promise<void>((r) => (h.releaseShot = r))
    const p = join(h.root, 'tmp', `shot-${h.shots.length}.png`)
    writeFileSync(p, 'png')
    h.shots.push(p)
    return p
  }
}))
vi.mock('../private-window', () => ({ isSensitiveCaptureContext: async () => h.sensitive }))
vi.mock('../capture-utils', () => ({ waitForExit: async () => {}, writeContextFile: async () => {} }))
vi.mock('../whisper', () => ({ transcribe: async () => ({ ok: false, error: 'no audio', tookMs: 0, engine: 'none', fellBack: false }) }))
vi.mock('../devices', () => ({ listAvDevices: async () => ({ audio: [] }), resolveDeviceIndex: () => 0 }))
vi.mock('../ensure-ffmpeg', () => ({ ensureFfmpeg: () => null }))
vi.mock('../recording-recovery', () => ({ markRecording: (): void => {}, clearRecordingMark: (): void => {} }))
vi.mock('../native-mic', () => ({
  startNativeListen: async () => {},
  stopNativeListen: async () => {},
  cancelNativeListen: (): void => {},
  isNativeListening: () => false
}))

const { startListen, stopListen, cancelListen } = await import('../listen-recorder')

async function listenOnce(): Promise<{ screenshotPath?: string; folder: string }> {
  await startListen()
  const res = await stopListen()
  return res!
}

beforeEach(() => {
  h.root = mkdtempSync(join(tmpdir(), 'mm-listen-shot-'))
  mkdirSync(join(h.root, 'tmp'), { recursive: true })
  h.incognito = false
  h.screenshotPref = true
  h.sensitive = false
  h.shots = []
  h.contextCalls = 0
  h.holdShot = false
  h.releaseShot = null
})

describe('screenshot taken while voice typing', () => {
  it('with the setting on, the screen is saved into the recording folder', async () => {
    const res = await listenOnce()
    expect(res.screenshotPath).toBe(join(res.folder, 'screenshot.jpg'))
    expect(existsSync(res.screenshotPath!)).toBe(true)
    expect(existsSync(h.shots[0])).toBe(false)
  })

  it('with the setting off, no screenshot is taken at all', async () => {
    h.screenshotPref = false
    const res = await listenOnce()
    expect(res.screenshotPath).toBeUndefined()
    expect(h.shots).toHaveLength(0)
    expect(h.contextCalls).toBe(0)
  })

  it('in incognito, no screenshot is taken even with the setting on', async () => {
    h.incognito = true
    const res = await listenOnce()
    expect(res.screenshotPath).toBeUndefined()
    expect(h.shots).toHaveLength(0)
  })

  it('over a password manager or private browser window, no screenshot is taken', async () => {
    h.sensitive = true
    const res = await listenOnce()
    expect(res.screenshotPath).toBeUndefined()
    expect(h.shots).toHaveLength(0)
  })

  it('a listen cancelled before the screenshot lands leaves no screenshot file anywhere', async () => {
    h.holdShot = true
    await startListen()
    cancelListen()
    for (let i = 0; i < 10 && !h.releaseShot; i++) await new Promise((r) => setTimeout(r, 5))
    h.releaseShot!()
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5))
    expect(h.shots).toHaveLength(1)
    expect(existsSync(h.shots[0])).toBe(false)
    expect(readdirSync(join(h.root, 'captures'))).toEqual([])
  })
})
