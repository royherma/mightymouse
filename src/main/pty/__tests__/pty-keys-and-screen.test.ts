import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  nativeImage: { createFromBitmap: () => ({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) }) }
}))

import { encodePaneKeys } from '../pty-keys'
import { VtScreen, type VtModes } from '../vt-screen'

const DEFAULT_MODES: VtModes = { bracketedPaste: false, appCursor: false, mouseTracking: 'none' }

describe('encodePaneKeys', () => {
  it('encodes standard keys, ctrl keys, and bracketed paste', () => {
    expect(encodePaneKeys([{ text: 'hi' }, { key: 'Enter' }], DEFAULT_MODES)).toBe('hi\r')
    expect(encodePaneKeys([{ key: 'C-c' }], DEFAULT_MODES)).toBe('\x03')
    expect(encodePaneKeys([{ paste: 'line1\nline2' }], DEFAULT_MODES)).toBe('line1\nline2')
    expect(encodePaneKeys([{ paste: 'line1\nline2' }], { ...DEFAULT_MODES, bracketedPaste: true })).toBe(
      '\x1b[200~line1\nline2\x1b[201~'
    )
  })

  it('respects appCursor and mouseTracking modes', () => {
    expect(encodePaneKeys([{ key: 'Up' }], DEFAULT_MODES)).toBe('\x1b[A')
    expect(encodePaneKeys([{ key: 'Up' }], { ...DEFAULT_MODES, appCursor: true })).toBe('\x1bOA')
    expect(encodePaneKeys([{ wheel: 'up', col: 4, row: 2 }], DEFAULT_MODES)).toBeNull()
    expect(
      encodePaneKeys([{ wheel: 'up', col: 4, row: 2 }], { ...DEFAULT_MODES, mouseTracking: 'any' })
    ).toBe('\x1b[<64;5;3M')
  })
})

describe('VtScreen', () => {
  it('overwrites the attachment count after a wide paperclip', async () => {
    const screen = new VtScreen(80, 10)
    await new Promise<void>((resolve) =>
      screen.write('  ▸ 📎 1 media attached\r\n\r\n> \x1b[2A\x1b[5C\x1b[K2 media attached', resolve)
    )
    expect(screen.captureScreen(0).text).toContain('📎 2 media attached')
    screen.dispose()
  })

  it('serializes ANSI SGR output and supports findInScreen', async () => {
    const screen = new VtScreen(40, 10)
    await new Promise<void>((resolve) =>
      screen.write('\x1b[32mPASS\x1b[0m hello world\r\nsecond line\r\n', resolve)
    )
    const snap = screen.captureScreen(0)
    expect(snap.cols).toBe(40)
    expect(snap.rows).toBe(10)
    expect(snap.streamed).toBe(true)
    expect(snap.text).toContain('\x1b[0;32mPASS\x1b[0m hello world')
    const found = screen.find('world')
    expect(found?.matches).toEqual([{ line: 0, col: 11, len: 5 }])
    screen.dispose()
  })
})
