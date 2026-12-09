import { describe, it, expect, beforeEach, vi } from 'vitest'

const SOCKET = '/private/tmp/tmux-502/default'
const ORIG_LAYOUT = 'bb62,145x41,0,0{48x41,0,0,1,48x41,49,0,2,47x41,98,0,3}'

interface SimWindow {
  id: string
  w: number
  h: number
  layout: string
  zoomed: boolean
  windowSize: 'latest' | 'manual'
  grownOpt: string
  panes: Record<string, { w: number; h: number }>
  resizes: Array<{ w: number; h: number }>
  restores: number
}

let win: SimWindow

function resetSim(): void {
  win = {
    id: '@1',
    w: 145,
    h: 41,
    layout: ORIG_LAYOUT,
    zoomed: false,
    windowSize: 'latest',
    grownOpt: '',
    panes: {
      '%1': { w: 48, h: 20 },
      '%2': { w: 48, h: 20 },
      '%3': { w: 48, h: 20 },
      '%4': { w: 48, h: 20 }
    },
    resizes: [],
    restores: 0
  }
}

vi.mock('child_process', () => ({
  execFile: vi.fn(
    (
      cmd: string,
      args: string[],
      _opts: unknown,
      cb: (e: Error | null, stdout?: string) => void
    ) => {
      // Yield on a tick so concurrent calls genuinely overlap like real tmux spawns.
      queueMicrotask(() => {
        if (!cmd.endsWith('/tmux') && cmd !== 'tmux') {
          return cb(new Error(`unexpected command: ${cmd}`))
        }
        const sub = args.find((a) => !a.startsWith('-') && a !== SOCKET)
        if (sub === 'list-clients') {
          return cb(null, 'focused\n')
        }
        if (sub === 'display') {
          const fmt = args[args.length - 1]
          if (fmt === '#{window_id} #{window_zoomed_flag}') {
            return cb(null, `${win.id} ${win.zoomed ? '1' : '0'}\n`)
          }
          if (fmt === '#{window_zoomed_flag}') {
            return cb(null, `${win.zoomed ? '1' : '0'}\n`)
          }
          if (fmt === '#{window_layout}\t#{window_width}\t#{window_height}') {
            return cb(null, `${win.layout}\t${win.w}\t${win.h}\n`)
          }
        }
        if (sub === 'list-panes') {
          const out = Object.entries(win.panes)
            .map(([id, p]) => `${id} ${p.w} ${p.h}`)
            .join('\n')
          return cb(null, `${out}\n`)
        }
        if (sub === 'set-option') {
          if (args.includes('-u')) {
            const opt = args[args.length - 1]
            if (opt === 'window-size') win.windowSize = 'latest'
            if (opt === '@mm-grown') win.grownOpt = ''
          } else {
            const opt = args[args.length - 2]
            const val = args[args.length - 1]
            if (opt === '@mm-grown') win.grownOpt = val
          }
          return cb(null, '')
        }
        if (sub === 'resize-window') {
          if (args.includes('-A')) {
            win.w = 145
            win.h = 41
            win.restores++
            return cb(null, '')
          }
          const x = Number(args[args.indexOf('-x') + 1])
          const y = Number(args[args.indexOf('-y') + 1])
          win.w = x
          win.h = y
          win.windowSize = 'manual'
          win.layout = `grown-${x}x${y}`
          win.resizes.push({ w: x, h: y })
          return cb(null, '')
        }
        if (sub === 'select-layout') {
          win.layout = args[args.length - 1]
          return cb(null, '')
        }
        return cb(null, '')
      })
    }
  )
}))

vi.mock('../../../shared/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../shared/env')>()),
  devLog: { warn: vi.fn(), log: vi.fn() }
}))

vi.mock('../../platform', () => ({
  resolveBinary: vi.fn((name: string) => (name === 'tmux' ? '/opt/homebrew/bin/tmux' : null))
}))

import {
  growUserWindow,
  restoreUserWindow,
  restoreAllUserWindows,
  suspendWindowsForHostApp,
  resumeSuspendedWindows
} from '../origin-resolver'

describe('growUserWindow lifecycle & concurrency', () => {
  beforeEach(async () => {
    await restoreAllUserWindows()
    resetSim()
  })

  it('serializes 4 concurrent tiles on the same window: captures original layout once, resizes once, and keeps all wants', async () => {
    const origins = ['%1', '%2', '%3', '%4'].map((tmuxPane) => ({
      tmuxPane,
      tmuxSocket: SOCKET,
      cmuxBundleId: 'com.cmuxterm.app'
    }))

    await Promise.all(origins.map((o) => growUserWindow(o, 90, 30, 'com.mightymouse.app')))

    expect(win.resizes).toHaveLength(1)
    expect(win.grownOpt).toBe(ORIG_LAYOUT)
    expect(win.w).toBeGreaterThan(145)

    // Unmounting 1 of 4 tiles must NOT shrink the window while 3 tiles remain.
    await restoreUserWindow(origins[0])
    expect(win.restores).toBe(0)
    expect(win.w).toBeGreaterThan(145)

    // Unmounting the remaining 3 shrinks back to the exact original layout.
    await restoreUserWindow(origins[1])
    await restoreUserWindow(origins[2])
    expect(win.restores).toBe(0)
    await restoreUserWindow(origins[3])
    expect(win.restores).toBe(1)
    expect(win.layout).toBe(ORIG_LAYOUT)
    expect(win.windowSize).toBe('latest')
    expect(win.grownOpt).toBe('')
  })

  it('does NOT shrink when switching to unrelated apps (Chrome), ONLY when switching to cmux, and resumes cleanly', async () => {
    const origin = { tmuxPane: '%1', tmuxSocket: SOCKET, cmuxBundleId: 'com.cmuxterm.app' }
    await growUserWindow(origin, 90, 30, 'com.mightymouse.app')
    expect(win.resizes).toHaveLength(1)
    const grownW = win.w

    // Switching to Chrome or Antigravity leaves the window untouched.
    await suspendWindowsForHostApp('com.google.Chrome')
    expect(win.restores).toBe(0)
    expect(win.w).toBe(grownW)

    // Switching back to MightyMouse when nothing was suspended does zero resizes.
    await resumeSuspendedWindows()
    expect(win.resizes).toHaveLength(1)

    // Switching to cmux immediately restores the original 145x41 grid.
    await suspendWindowsForHostApp('com.cmuxterm.app')
    expect(win.restores).toBe(1)
    expect(win.w).toBe(145)
    expect(win.layout).toBe(ORIG_LAYOUT)
    expect(win.windowSize).toBe('latest')

    // Switching back to MightyMouse re-grows cleanly in a single resize.
    await resumeSuspendedWindows()
    expect(win.resizes).toHaveLength(2)
    expect(win.w).toBe(grownW)
  })

  it('never grows cmux while cmux is currently frontmost, then grows once MightyMouse activates', async () => {
    const origin = { tmuxPane: '%1', tmuxSocket: SOCKET, cmuxBundleId: 'com.cmuxterm.app' }
    await growUserWindow(origin, 90, 30, 'com.cmuxterm.app')
    expect(win.resizes).toHaveLength(0)
    expect(win.w).toBe(145)

    await resumeSuspendedWindows()
    expect(win.resizes).toHaveLength(1)
    expect(win.w).toBeGreaterThan(145)
  })

  it('restoreAllUserWindows cleans up everything on app quit', async () => {
    const origin = { tmuxPane: '%1', tmuxSocket: SOCKET, cmuxBundleId: 'com.cmuxterm.app' }
    await growUserWindow(origin, 90, 30, 'com.mightymouse.app')
    expect(win.windowSize).toBe('manual')

    await restoreAllUserWindows()
    expect(win.restores).toBe(1)
    expect(win.windowSize).toBe('latest')
    expect(win.layout).toBe(ORIG_LAYOUT)
  })
})
