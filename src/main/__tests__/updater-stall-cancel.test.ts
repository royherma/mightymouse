import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type FakeRequest = EventEmitter & { abort: ReturnType<typeof vi.fn> }

const h = vi.hoisted(() => {
  const state = {
    handlers: {} as Record<string, (...a: unknown[]) => void>,
    power: {} as Record<string, () => void>,
    tokens: [] as { cancel: ReturnType<typeof vi.fn> }[],
    requests: [] as FakeRequest[],
    cancelIsDeaf: false,
    cancelEmitsError: false,
    failChecks: 0,
    trackError: vi.fn(),
    makeRequest: null as null | (() => FakeRequest),
    autoUpdater: null as unknown as Record<string, unknown>
  }
  state.autoUpdater = {
    on: (event: string, cb: (...a: unknown[]) => void) => {
      state.handlers[event] = cb
    },
    httpExecutor: { createRequest: () => state.makeRequest!() },
    checkForUpdates: vi.fn(async () => {
      if (state.failChecks > 0) {
        state.failChecks--
        throw new Error('net::ERR_INTERNET_DISCONNECTED')
      }
      let reject!: (e: Error) => void
      const downloadPromise = new Promise<string[]>((_, r) => {
        reject = r
      })
      const request = (state.autoUpdater.httpExecutor as { createRequest: () => FakeRequest }).createRequest()
      request.on('error', (e: Error) => reject(e))
      const cancellationToken = {
        cancel: vi.fn(() => {
          if (state.cancelEmitsError) state.handlers.error(new Error('cancelled'))
          if (!state.cancelIsDeaf) reject(new Error('cancelled'))
        })
      }
      state.tokens.push(cancellationToken)
      return { downloadPromise, cancellationToken }
    })
  }
  return state
})

vi.mock('electron', () => ({
  app: { isPackaged: true, isInApplicationsFolder: () => true, getPath: () => '/tmp', getName: () => 'MightyMouse' },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: { on: (event: string, cb: () => void) => void (h.power[event] = cb) },
  dialog: {},
  shell: {}
}))
vi.mock('electron-updater', () => ({ autoUpdater: h.autoUpdater }))
vi.mock('node:fs/promises', () => ({ rm: async () => {} }))
vi.mock('../analytics', () => ({ track: () => {}, trackError: h.trackError }))
vi.mock('../store/prefs', () => ({
  PREFS: { getLastSeenVersion: () => '0.0.0', setLastSeenVersion: () => {} }
}))
vi.mock('../../shared/config', () => ({ CONFIG: { IS_STAGING: false, APP_VERSION: '0.0.0' } }))

const FIVE_MIN = 5 * 60 * 1000
const FOUR_HOURS = 4 * 60 * 60 * 1000
const realPlatform = process.platform
const realResourcesPath = process.resourcesPath
let resources = ''

const checks = (): number => h.autoUpdater.checkForUpdates.mock.calls.length
const stalledReports = (): unknown[] =>
  h.trackError.mock.calls.filter(([e]) => (e as { kind: string }).kind === 'update_stalled')

async function start(): Promise<void> {
  vi.resetModules()
  const { setupAutoUpdater } = await import('../updater')
  setupAutoUpdater()
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  resources = mkdtempSync(join(tmpdir(), 'mm-updater-'))
  writeFileSync(join(resources, 'app-update.yml'), '')
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
  h.handlers = {}
  h.power = {}
  h.tokens = []
  h.requests = []
  h.cancelIsDeaf = false
  h.cancelEmitsError = false
  h.failChecks = 0
  h.trackError.mockClear()
  h.autoUpdater.checkForUpdates.mockClear()
  h.makeRequest = () => {
    const req = Object.assign(new EventEmitter(), { abort: vi.fn() })
    h.requests.push(req)
    return req
  }
})
afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(process, 'platform', { value: realPlatform })
  Object.defineProperty(process, 'resourcesPath', { value: realResourcesPath, configurable: true })
  rmSync(resources, { recursive: true })
})

describe('a stalled update download is really cancelled and retried', () => {
  it('a delta download that ignores its cancel token is ended by aborting its request, then retried', async () => {
    h.cancelIsDeaf = true
    await start()
    h.handlers['download-progress']({ percent: 40, transferred: 40, total: 100 })

    await vi.advanceTimersByTimeAsync(FIVE_MIN)

    expect(h.tokens[0].cancel).toHaveBeenCalled()
    expect(h.requests[0].abort).toHaveBeenCalled()
    expect(checks()).toBe(2)
  })

  it('a download that never reports any progress is still treated as stalled after 5 minutes', async () => {
    await start()

    await vi.advanceTimersByTimeAsync(FIVE_MIN)

    expect(h.tokens[0].cancel).toHaveBeenCalled()
    expect(checks()).toBe(2)
  })

  it('the error from our own cancel is not reported as an update failure', async () => {
    h.cancelEmitsError = true
    await start()
    h.handlers['download-progress']({ percent: 10, transferred: 10, total: 100 })
    await vi.advanceTimersByTimeAsync(FIVE_MIN)
    expect(h.tokens[0].cancel).toHaveBeenCalled()
    expect(h.trackError).not.toHaveBeenCalled()
  })

  it('a retry check that fails offline does not use up the retry for the next 4-hour cycle', async () => {
    await start()
    h.failChecks = 1
    h.handlers['download-progress']({ percent: 10, transferred: 10, total: 100 })
    await vi.advanceTimersByTimeAsync(FIVE_MIN)
    expect(checks()).toBe(2)
    expect(stalledReports()).toEqual([])

    await vi.advanceTimersByTimeAsync(FOUR_HOURS - FIVE_MIN)
    expect(checks()).toBe(3)
    h.handlers['download-progress']({ percent: 10, transferred: 10, total: 100 })
    await vi.advanceTimersByTimeAsync(FIVE_MIN)

    expect(checks()).toBe(4)
    expect(stalledReports()).toEqual([])
  })

  it('sleep cancels the download and waking checks again after 10 seconds, without reporting a stall', async () => {
    await start()
    h.power.suspend()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.tokens[0].cancel).toHaveBeenCalled()

    h.power.resume()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(checks()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(checks()).toBe(2)
    expect(stalledReports()).toEqual([])
  })

  it('a check while a download is still running does not start a second one', async () => {
    await start()
    const { checkForUpdates } = await import('../updater')
    await checkForUpdates()
    expect(checks()).toBe(1)
  })
})
