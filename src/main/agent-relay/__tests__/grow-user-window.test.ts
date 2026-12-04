import { beforeEach, describe, expect, it, vi } from 'vitest'

const LAYOUT = 'b25d,200x50,0,0{100x50,0,0,1,99x50,101,0,2}'

const h = vi.hoisted(() => ({
  calls: [] as string[][],
  clients: '',
  zoomed: '0',
  windows: ''
}))

vi.mock('child_process', () => ({
  execFile: vi.fn((_cmd: string, args: string[], _opts: unknown, cb: (e: Error | null, stdout?: string) => void) => {
    h.calls.push(args)
    if (args.includes('list-clients')) return cb(null, h.clients)
    if (args.includes('#{window_id} #{window_zoomed_flag}')) return cb(null, `@7 ${h.zoomed}\n`)
    if (args.some((a) => a.startsWith('#{window_layout}'))) return cb(null, `${LAYOUT}\t200\t50\n`)
    if (args.includes('list-panes')) return cb(null, '%1 100 50\n%2 99 50\n')
    if (args.includes('list-windows')) return cb(null, h.windows)
    return cb(null, '')
  })
}))

vi.mock('../../../shared/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../shared/env')>()),
  devLog: { warn: vi.fn(), log: vi.fn() }
}))

vi.mock('../../platform', () => ({ resolveBinary: vi.fn(() => '/opt/homebrew/bin/tmux') }))
vi.mock('fs', () => ({ existsSync: vi.fn(() => false) }))

let mod: typeof import('../origin-resolver')

const left = { tmuxPane: '%1' } as never
const right = { tmuxPane: '%2' } as never

const resizes = (): string[][] =>
  h.calls.filter((a) => a.includes('resize-window') && a.includes('-x')).map((a) => [a[a.indexOf('-x') + 1], a[a.indexOf('-y') + 1]])
const writes = (): string[][] =>
  h.calls.filter((a) => ['set-option', 'resize-window', 'select-layout'].some((verb) => a.includes(verb)))

beforeEach(async () => {
  h.calls = []
  h.clients = 'attached,focused,UTF-8\n'
  h.zoomed = '0'
  h.windows = ''
  vi.resetModules()
  mod = await import('../origin-resolver')
})

describe('growUserWindow', () => {
  it('grows the window so the pane keeps its share of it at the tile size, and saves the layout once', async () => {
    await expect(mod.growUserWindow(left, 150, 60)).resolves.toBe(false)
    expect(resizes()).toEqual([['300', '60']])
    expect(h.calls.filter((a) => a.includes('@mm-grown'))).toEqual([['set-option', '-w', '-t', '@7', '@mm-grown', LAYOUT]])
  })

  it('ignores a re-ask within 2 cells and grows to the biggest need across panes', async () => {
    await mod.growUserWindow(left, 150, 60)
    await mod.growUserWindow(left, 151, 61)
    expect(resizes()).toEqual([['300', '60']])
    await mod.growUserWindow(right, 160, 40)
    expect(resizes()).toEqual([['300', '60'], ['324', '61']])
    expect(h.calls.filter((a) => a.includes('@mm-grown'))).toHaveLength(1)
  })

  it('caps the window at 1000x500 cells', async () => {
    await mod.growUserWindow(left, 900, 900)
    expect(resizes()).toEqual([['1000', '500']])
  })

  it('never touches a window the user zoomed', async () => {
    h.zoomed = '1'
    await expect(mod.growUserWindow(left, 150, 60)).resolves.toBe(false)
    expect(writes()).toEqual([])
  })

  it('never grows a pane no user terminal is showing', async () => {
    h.clients = ''
    await expect(mod.growUserWindow(left, 150, 60)).resolves.toBe(false)
    expect(writes()).toEqual([])
  })
})

describe('restoreUserWindow', () => {
  it('keeps the window grown while another tile still needs it, then puts the saved layout back', async () => {
    await mod.growUserWindow(left, 150, 60)
    await mod.growUserWindow(right, 160, 40)
    h.calls = []
    await expect(mod.restoreUserWindow(left)).resolves.toBe(true)
    expect(writes()).toEqual([])
    await expect(mod.restoreUserWindow(right)).resolves.toBe(true)
    expect(writes()).toEqual([
      ['set-option', '-w', '-u', '-t', '@7', 'window-size'],
      ['resize-window', '-A', '-t', '@7'],
      ['set-option', '-w', '-u', '-t', '@7', '@mm-grown'],
      ['select-layout', '-t', '@7', LAYOUT]
    ])
  })

  it('a second restore of the same pane does nothing', async () => {
    await mod.growUserWindow(left, 150, 60)
    await mod.restoreUserWindow(left)
    h.calls = []
    await expect(mod.restoreUserWindow(left)).resolves.toBe(false)
    expect(writes()).toEqual([])
  })

  it('a pane that was never grown is left alone', async () => {
    await expect(mod.restoreUserWindow(left)).resolves.toBe(false)
    expect(h.calls).toEqual([])
  })
})

describe('restoreStrayWindows', () => {
  it('shrinks back only windows left grown by an earlier run', async () => {
    h.windows = `@7\t${LAYOUT}\n@8\t\n`
    await mod.restoreStrayWindows()
    expect(h.calls.filter((a) => a.includes('select-layout'))).toEqual([['select-layout', '-t', '@7', LAYOUT]])
    expect(writes().some((a) => a.includes('@8'))).toBe(false)
  })

  it('leaves a window this run is still growing', async () => {
    await mod.growUserWindow(left, 150, 60)
    h.windows = `@7\t${LAYOUT}\n`
    h.calls = []
    await mod.restoreStrayWindows()
    expect(writes()).toEqual([])
  })
})
