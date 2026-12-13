import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG } from '../../../shared/config'

const HOME = mkdtempSync(join(tmpdir(), 'mm-seesay-'))
mkdirSync(join(HOME, CONFIG.APP_NAME, 'runs'), { recursive: true })
mkdirSync(join(HOME, CONFIG.APP_NAME, 'captures'), { recursive: true })

vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os')
  return { ...actual, homedir: () => HOME }
})
vi.mock('../../hud-window', () => ({ runningHud: vi.fn(), failHud: vi.fn() }))
vi.mock('../../backend/hud-run', () => ({ runHudRun: vi.fn(), clearHudThread: vi.fn() }))
vi.mock('../../store/events', () => ({ EVENTS: { append: vi.fn() } }))
let incognito = false
vi.mock('../../store/prefs', () => ({ PREFS: { getIncognito: () => incognito, getBackend: () => 'claude' } }))
vi.mock('../../store/history', async () => {
  const actual = await vi.importActual<typeof import('../../store/history')>('../../store/history')
  return { ...actual, HISTORY: { append: vi.fn() } }
})
vi.mock('../../store/mighty', () => ({ MIGHTY: { appendTurn: vi.fn(() => 'sess-1') } }))
vi.mock('../../estimator/duration-estimator', () => ({ estimateDuration: () => ({ etaMs: 0 }) }))
vi.mock('../../backend/context-memory', () => ({ buildMemoryBlob: () => '' }))

const CAPTURES = join(HOME, CONFIG.APP_NAME, 'captures')

let logCapture: typeof import('../capture-actions').logCapture
let LOG: string

function listenFolder(name: string): string {
  const dir = join(CAPTURES, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'audio.wav'), 'wav')
  writeFileSync(join(dir, 'screenshot.jpg'), 'jpg')
  writeFileSync(
    join(dir, 'context-listen-start.txt'),
    '# listen-start\nfront_app: Slack\nwindow_title: #launch\nbrowser_url: https://app.slack.com/x?a=1\n'
  )
  return dir
}

function rows(): Array<Record<string, unknown>> {
  if (!existsSync(LOG)) return []
  return readFileSync(LOG, 'utf-8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

describe('see-say-action log written after voice typing', () => {
  beforeAll(async () => {
    ;({ logCapture } = await import('../capture-actions'))
    LOG = (await import('../../store/paths')).PATHS.SEE_SAY_ACTION_LOG
  })
  beforeEach(() => {
    incognito = false
    rmSync(LOG, { force: true })
  })

  it('one row pairs what was on screen with what was said and what happened to it, paths in the moved run folder', () => {
    const src = listenFolder('listen-a')
    const res = logCapture({
      runId: 'run-a',
      kind: 'listen',
      folder: src,
      transcript: '  ship the launch post  ',
      screenshotPath: join(src, 'screenshot.jpg'),
      durationS: 4.2,
      outcome: { action: 'pasted', submitted: true }
    })
    const [row] = rows()
    expect(rows()).toHaveLength(1)
    expect(res.folder).not.toBe(src)
    expect(row).toEqual({
      ts: expect.any(String),
      run_id: 'run-a',
      see: {
        image: join(res.folder, 'screenshot.jpg'),
        app: 'Slack',
        title: '#launch',
        url: 'https://app.slack.com/x?a=1'
      },
      say: { text: 'ship the launch post', audio: join(res.folder, 'audio.wav'), duration_s: 4.2 },
      action: { action: 'pasted', submitted: true }
    })
    expect(existsSync((row.see as { image: string }).image)).toBe(true)
  })

  it('without a screenshot the row still records the words and the app', () => {
    const src = listenFolder('listen-b')
    logCapture({ runId: 'run-b', kind: 'listen', folder: src, transcript: 'hello', outcome: { action: 'copied' } })
    const [row] = rows()
    expect(row.see).toEqual({ app: 'Slack', title: '#launch', url: 'https://app.slack.com/x?a=1' })
    expect((row.say as { text: string }).text).toBe('hello')
  })

  it('incognito writes no row', () => {
    incognito = true
    const src = listenFolder('listen-c')
    logCapture({ runId: 'run-c', kind: 'listen', folder: src, transcript: 'secret plans', outcome: { action: 'pasted' } })
    expect(rows()).toHaveLength(0)
  })

  it('an empty transcript or a non-voice capture writes no row', () => {
    logCapture({ runId: 'run-d', kind: 'listen', folder: listenFolder('listen-d'), transcript: '   ' })
    const shot = join(CAPTURES, 'shot-e')
    mkdirSync(shot, { recursive: true })
    logCapture({ runId: 'run-e', kind: 'screenshot', folder: shot, transcript: 'caption' })
    expect(rows()).toHaveLength(0)
  })

  it('rows append, one JSON object per line, in the order spoken', () => {
    logCapture({ runId: 'run-f', kind: 'listen', folder: listenFolder('listen-f'), transcript: 'first' })
    logCapture({ runId: 'run-g', kind: 'listen', folder: listenFolder('listen-g'), transcript: 'second' })
    expect(rows().map((r) => r.run_id)).toEqual(['run-f', 'run-g'])
  })
})
