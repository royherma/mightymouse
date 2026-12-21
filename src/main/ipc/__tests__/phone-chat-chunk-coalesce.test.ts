import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CONFIG } from '../../../shared/config'

type RunOpts = { onEvent?: (e: unknown) => void; onPhase?: (phase: string, detail?: string) => void }
type Run = (opts: RunOpts) => Promise<unknown>

const sent: Array<Record<string, unknown>> = []
let run: Run = async () => ({ answer: '', sessionId: 's1', artifacts: [] })

vi.mock('electron', () => {
  const stub: Record<string, unknown> = new Proxy({}, { get: () => () => stub })
  return { default: stub, nativeImage: stub, app: { getPath: () => '/tmp', isPackaged: false, on: () => {}, getVersion: () => '0' }, ipcMain: { handle: () => {}, on: () => {} }, BrowserWindow: class {}, screen: stub, shell: stub, systemPreferences: stub, nativeTheme: stub, Menu: stub, Tray: class {}, clipboard: stub, globalShortcut: stub, powerMonitor: stub, Notification: class {} }
})
vi.mock('../../phone-remote/server', () => ({ sendToPhone: (m: Record<string, unknown>) => sent.push(m) }))
vi.mock('../../store/mighty', () => ({
  onProjectsWritten: () => {},
  MIGHTY: { getSession: () => ({ id: 's1', title: 't', turns: [] }), getProject: () => null, newSession: () => ({ id: 's1', title: 't' }) }
}))
vi.mock('../../mighty/run-mighty', () => ({ runMighty: (opts: RunOpts) => run(opts) }))

import { handleChatSend } from '../phone-remote-chat'

const text = (t: string): { kind: string; text: string } => ({ kind: 'text', text: t })
const shape = (): string[] =>
  sent.map((m) =>
    m.type === 'chatChunk' ? (m.phase ? `phase:${m.phase}` : `chunk:${m.chunk}`) : String(m.type)
  )

describe('phone chat streaming coalesces text chunks', () => {
  beforeEach(() => {
    sent.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('sends a burst of text as one chunk, in order, before the turn is done', async () => {
    run = async (opts) => {
      for (const t of ['Hel', 'lo ', 'there']) opts.onEvent?.(text(t))
      return { answer: 'Hello there', sessionId: 's1', artifacts: [] }
    }
    await handleChatSend('s1', 'hi')
    expect(shape()).toEqual(['chatTurnStart', 'chunk:Hello there', 'chatTurnDone'])
  })

  it('flushes buffered text before a phase so the phone never sees them out of order', async () => {
    run = async (opts) => {
      opts.onEvent?.(text('A'))
      opts.onEvent?.(text('B'))
      opts.onPhase?.('tool', 'Bash')
      opts.onEvent?.(text('C'))
      return { answer: 'ABC', sessionId: 's1', artifacts: [] }
    }
    await handleChatSend('s1', 'hi')
    expect(shape()).toEqual(['chatTurnStart', 'chunk:AB', 'phase:tool', 'chunk:C', 'chatTurnDone'])
  })

  it('drops empty text events instead of sending empty chunks', async () => {
    run = async (opts) => {
      opts.onEvent?.(text(''))
      opts.onEvent?.({ kind: 'other', text: 'ignored' })
      return { answer: '', sessionId: 's1', artifacts: [] }
    }
    await handleChatSend('s1', 'hi')
    expect(shape()).toEqual(['chatTurnStart', 'chatTurnDone'])
  })

  it('still delivers the buffered text when the run throws', async () => {
    run = async (opts) => {
      opts.onEvent?.(text('partial'))
      throw new Error('boom')
    }
    await handleChatSend('s1', 'hi')
    expect(shape()).toEqual(['chatTurnStart', 'chunk:partial', 'chatTurnDone'])
    expect(sent.at(-1)).toMatchObject({ ok: false })
  })

  it('sends text on the coalesce timer while the run is still going', async () => {
    vi.useFakeTimers()
    let finish: () => void = () => {}
    run = (opts) =>
      new Promise((resolve) => {
        opts.onEvent?.(text('first'))
        finish = () => {
          opts.onEvent?.(text('second'))
          resolve({ answer: 'firstsecond', sessionId: 's1', artifacts: [] })
        }
      })
    const done = handleChatSend('s1', 'hi')
    await vi.advanceTimersByTimeAsync(CONFIG.PHONE_REMOTE.CHAT_CHUNK_COALESCE_MS - 1)
    expect(shape()).toEqual(['chatTurnStart'])
    await vi.advanceTimersByTimeAsync(1)
    expect(shape()).toEqual(['chatTurnStart', 'chunk:first'])
    finish()
    await done
    expect(shape()).toEqual(['chatTurnStart', 'chunk:first', 'chunk:second', 'chatTurnDone'])
  })
})
