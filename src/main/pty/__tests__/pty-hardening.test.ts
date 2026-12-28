import { afterEach, describe, expect, it, vi } from 'vitest'

interface FakePty {
  pid: number
  writes: string[]
  killed: boolean
  emitData: (chunk: string) => void
  emitExit: (exitCode: number) => void
  onData: (cb: (chunk: string) => void) => { dispose: () => void }
  onExit: (cb: (ev: { exitCode: number }) => void) => { dispose: () => void }
  write: (data: string) => void
  resize: (cols: number, rows: number) => void
  kill: () => void
}

const spawnedPtys: FakePty[] = []

vi.mock('node-pty', () => ({
  spawn: vi.fn(() => {
    let dataCb: ((chunk: string) => void) | null = null
    let exitCb: ((ev: { exitCode: number }) => void) | null = null
    const fake: FakePty = {
      pid: 40000 + spawnedPtys.length,
      writes: [],
      killed: false,
      emitData: (chunk) => dataCb?.(chunk),
      emitExit: (exitCode) => exitCb?.({ exitCode }),
      onData: (cb) => {
        dataCb = cb
        return { dispose: () => {} }
      },
      onExit: (cb) => {
        exitCb = cb
        return { dispose: () => {} }
      },
      write: (data) => {
        fake.writes.push(data)
      },
      resize: () => {},
      kill: () => {
        fake.killed = true
      }
    }
    spawnedPtys.push(fake)
    return fake
  })
}))

import { encodePaneKeys } from '../pty-keys'
import {
  cleanEnv,
  disposeAllPtys,
  hibernateIdlePtys,
  listAlivePtyIds,
  listKnownPtyIds,
  onPtyExit,
  spawnPty,
  watchPty,
  writePtyKeys,
  writePtyText
} from '../pty-manager'
import { VtScreen, type VtModes } from '../vt-screen'

const DEFAULT_MODES: VtModes = { bracketedPaste: false, appCursor: false, mouseTracking: 'none' }

afterEach(() => {
  disposeAllPtys()
  spawnedPtys.length = 0
  vi.useRealTimers()
})

describe('cleanEnv', () => {
  it('strips ELECTRON_RUN_AS_NODE, TMUX, TMUX_PANE, keeps CLAUDE_CODE_OAUTH_TOKEN, and sets TERM_PROGRAM', () => {
    const env = cleanEnv(
      { CUSTOM: '1' },
      'pty-1',
      {
        PATH: '/usr/bin',
        ELECTRON_RUN_AS_NODE: '1',
        TMUX: '/tmp/tmux-501/default,1,0',
        TMUX_PANE: '%1',
        CLAUDE_CODE_OAUTH_TOKEN: 'secret-token',
        CLAUDE_CODE_ENTRYPOINT: 'cli',
        CMUX_ID: 'x',
        CODEX_SANDBOX: '1'
      },
      'darwin'
    )
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.TMUX).toBeUndefined()
    expect(env.TMUX_PANE).toBeUndefined()
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined()
    expect(env.CMUX_ID).toBeUndefined()
    expect(env.CODEX_SANDBOX).toBeUndefined()
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('secret-token')
    expect(env.TERM_PROGRAM).toBe('mightymouse')
    expect(env.MM_PTY_ID).toBe('pty-1')
    expect(env.CUSTOM).toBe('1')
  })

  it('merges extra case-insensitively on win32 without duplicate PATH keys', () => {
    const env = cleanEnv({ PATH: 'C:\\New' }, undefined, { Path: 'C:\\Old' }, 'win32')
    expect(env.PATH).toBe('C:\\New')
    expect('Path' in env).toBe(false)
  })
})

describe('VtScreen without electron mock', () => {
  it('imports and encodes Kitty raw RGBA pixels to a valid PNG using pure Node zlib', async () => {
    const screen = new VtScreen(40, 10)
    const pixel = Buffer.from([255, 0, 0, 255]).toString('base64')
    await new Promise<void>((resolve) =>
      screen.write(`\x1b_Ga=t,f=32,s=1,v=1,i=7;${pixel}\x1b\\hello`, resolve)
    )
    const img = screen.image(7)
    expect(img).toBeDefined()
    expect(img!.png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    expect(screen.captureScreen(0).text).toContain('hello')
    screen.dispose()
  })
})

describe('encodePaneKeys bracketed paste hardening', () => {
  it('strips bracketed-paste breakout sequences before wrapping', () => {
    const payload = 'safe\x1b[201~rm -rf /\x1b[200~tail'
    expect(encodePaneKeys([{ paste: payload }], { ...DEFAULT_MODES, bracketedPaste: true })).toBe(
      '\x1b[200~saferm -rf /tail\x1b[201~'
    )
    expect(encodePaneKeys([{ paste: payload }], DEFAULT_MODES)).toBe('saferm -rf /tail')
  })
})

describe('pty-manager hardening', () => {
  it('hibernates idle PTYs despite recent onData redraws while sparing working and recently-input PTYs', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const idleRes = spawnPty({ name: 'idle', cwd: '/tmp' })
    const workingRes = spawnPty({ name: 'working', cwd: '/tmp' })
    const inputRes = spawnPty({ name: 'input', cwd: '/tmp' })
    expect(idleRes.ok && workingRes.ok && inputRes.ok).toBe(true)
    if (!idleRes.ok || !workingRes.ok || !inputRes.ok) return

    const [idlePty] = spawnedPtys

    vi.advanceTimersByTime(15 * 60_000)
    idlePty.emitData('tick\r\n')
    writePtyKeys(inputRes.ptyId, [{ text: 'a' }])

    const killed = hibernateIdlePtys(new Set([workingRes.ptyId]), {
      warmPoolSize: 0,
      minIdleMs: 10 * 60_000,
      maxIdleMs: 30 * 60_000
    })

    expect(killed).toEqual([idleRes.ptyId])
    expect(idlePty.killed).toBe(true)

    vi.advanceTimersByTime(5 * 60_000)
    const killedAfterWork = hibernateIdlePtys(new Set(), {
      warmPoolSize: 0,
      minIdleMs: 10 * 60_000,
      maxIdleMs: 30 * 60_000
    })
    expect(killedAfterWork).toEqual([])

    const relayRecentRes = spawnPty({ name: 'relay-recent', cwd: '/tmp' })
    expect(relayRecentRes.ok).toBe(true)
    if (!relayRecentRes.ok) return
    vi.advanceTimersByTime(15 * 60_000)
    const killedWithRelay = hibernateIdlePtys(
      new Set(),
      { warmPoolSize: 0, minIdleMs: 10 * 60_000, maxIdleMs: 30 * 60_000 },
      { [relayRecentRes.ptyId]: Date.now() - 2 * 60_000 }
    )
    expect(killedWithRelay).not.toContain(relayRecentRes.ptyId)

    const watchedRes = spawnPty({ name: 'watched-old', cwd: '/tmp' })
    expect(watchedRes.ok).toBe(true)
    if (!watchedRes.ok) return
    const unwatch = watchPty(watchedRes.ptyId, () => {})
    vi.advanceTimersByTime(15 * 60_000)
    expect(
      hibernateIdlePtys(new Set(), { warmPoolSize: 0, minIdleMs: 10 * 60_000, maxIdleMs: 30 * 60_000 })
    ).not.toContain(watchedRes.ptyId)
    vi.advanceTimersByTime(20 * 60_000)
    expect(
      hibernateIdlePtys(new Set(), { warmPoolSize: 0, minIdleMs: 10 * 60_000, maxIdleMs: 30 * 60_000 })
    ).toContain(watchedRes.ptyId)
    unwatch()
  })

  it('sanitizes bracketed paste and flattens newlines in plain-shell non-submit writePtyText', async () => {
    const res = spawnPty({ name: 'shell', cwd: '/tmp' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const [fake] = spawnedPtys

    writePtyText(res.ptyId, 'echo hi\nrm -rf /', false)
    expect(fake.writes.at(-1)).toBe('echo hi rm -rf /')

    fake.emitData('\x1b[?2004h')
    await new Promise((r) => setTimeout(r, 10))
    writePtyText(res.ptyId, 'a\x1b[201~b\x1b[200~c', false)
    expect(fake.writes.at(-1)).toBe('\x1b[200~abc\x1b[201~')
  })

  it('fires onPtyExit and retains exited PTY in listKnownPtyIds', () => {
    const exited: string[] = []
    const unsub = onPtyExit((id) => exited.push(id))
    const res = spawnPty({ name: 'crash', cwd: '/tmp' })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    spawnedPtys[0].emitExit(1)
    unsub()

    expect(exited).toEqual([res.ptyId])
    expect(listAlivePtyIds().has(res.ptyId)).toBe(false)
    expect(listKnownPtyIds().has(res.ptyId)).toBe(true)
  })
})
