import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG } from '../../../shared/config'

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0', getPath: () => '/tmp', getAppPath: () => process.cwd() }
}))

const { sendPaneText } = await import('../picker-keys')

const TMUX = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'].find((p) => existsSync(p))
const START = '<<MM-START-7f3a>>'
const END = '<<MM-END-7f3a>>'

function longMessage(total: number): string {
  const filler = 'the quick brown fox jumps over the lazy dog 0123456789 '
  const middle = filler.repeat(Math.ceil(total / filler.length)).slice(0, total - START.length - END.length)
  return START + middle + END
}

async function waitFor(path: string, minChars: number): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const got = existsSync(path) ? readFileSync(path, 'utf8') : ''
    if (got.length >= minChars) return got
    await new Promise((r) => setTimeout(r, 50))
  }
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

describe.skipIf(!TMUX)('composer reply over the phone cap reaches the agent pane whole', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-long-reply-'))
  const socket = join(dir, 'tmux.sock')
  const out = join(dir, 'received.txt')
  let pane = ''

  beforeAll(async () => {
    const started = spawnSync(TMUX!, ['-S', socket, '-f', '/dev/null', 'new-session', '-d', '-x', '200', '-y', '50', '-P', '-F', '#{pane_id}', `stty raw -echo; exec cat > '${out}'`])
    pane = started.stdout.toString().trim()
    await new Promise((r) => setTimeout(r, 400))
  })

  afterAll(() => {
    spawnSync(TMUX!, ['-S', socket, 'kill-server'])
  })

  it('delivers a 20,000-char message with both markers and every character', async () => {
    const sent = longMessage(20_000)
    expect(sent.length).toBe(20_000)
    expect(CONFIG.AGENT_RELAY.REPLY_MAX_CHARS).toBeGreaterThan(CONFIG.PHONE_REMOTE.CHAT_MESSAGE_MAX_CHARS)

    const draft = sent.slice(0, CONFIG.AGENT_RELAY.REPLY_MAX_CHARS)
    const said = draft.trim().slice(0, CONFIG.AGENT_RELAY.REPLY_MAX_CHARS)
    expect(said).toBe(sent)

    const via = await sendPaneText({ tmuxPane: pane, tmuxSocket: socket } as never, said)
    expect(via).toBe('tmux')

    const received = (await waitFor(out, sent.length + 1)).replace(/\r$/, '')
    expect(received.length).toBe(sent.length)
    expect(received.startsWith(START)).toBe(true)
    expect(received.endsWith(END)).toBe(true)
    expect(received).toBe(sent)
  }, 15_000)
})
