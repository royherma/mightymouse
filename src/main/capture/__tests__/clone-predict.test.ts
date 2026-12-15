import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({
  installed: [] as string[],
  replies: {} as Record<string, { text: string; code: number }>,
  ran: [] as string[],
  present: vi.fn(),
  hide: vi.fn(),
  fail: vi.fn()
}))

vi.mock('fs', () => ({ existsSync: (p: string) => H.installed.includes(p), appendFileSync: vi.fn(), readFileSync: vi.fn(), statSync: vi.fn() }))
vi.mock('../../store/paths', () => ({ PATHS: { AUTH_SESSION: 'signed-in', SEE_SAY_ACTION_LOG: 'none', TMP: '/tmp', CLONE_FEEDBACK_LOG: 'none' } }))
vi.mock('../../store/prefs', () => ({ PREFS: { getBackend: () => 'codex', getIncognito: () => false } }))
vi.mock('../../platform', () => ({ captureContext: async () => ({}), captureScreenshot: async () => '/tmp/shot.png' }))
vi.mock('../ocr', () => ({ ocrImage: async () => '' }))
vi.mock('../../backend/adapters', () => ({
  BACKENDS: { claude: { binPath: 'claude' }, codex: { binPath: 'codex' }, antigravity: { binPath: 'agy' }, mightymouse: {}, gemini: {}, openrouter: {} }
}))
vi.mock('../../backend/runner', () => ({
  runBackend: async (o: { backend: string; onDone: (text: string, code: number) => void }) => {
    H.ran.push(o.backend)
    const reply = H.replies[o.backend] ?? { text: 'not set up', code: 1 }
    o.onDone(reply.text, reply.code)
  }
}))
vi.mock('../../hud-window', () => ({ startHud: vi.fn(), failHud: H.fail }))
vi.mock('../../insights/insights-manager', () => ({ showExternalLoading: vi.fn(), hideExternalBubble: H.hide, presentExternalSuggestions: H.present }))

import { runClonePredict } from '../clone-predict'

const moves = (...list: object[]): string => `Here you go:\n\`\`\`json\n${JSON.stringify({ moves: list })}\n\`\`\``
const shown = (): unknown[] => H.present.mock.calls[0][0].suggestions

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no local server')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(H, { installed: ['claude', 'codex', 'agy'], replies: {}, ran: [] })
  for (const fn of [H.present, H.hide, H.fail]) fn.mockReset()
})

describe('What would I do?', () => {
  it('moves to the next installed AI when mine fails or answers nonsense, and stops at the first real answer', async () => {
    H.installed = ['codex', 'claude', 'agy', 'signed-in']
    H.replies = { codex: { text: 'usage limit', code: 1 }, claude: { text: 'I cannot help', code: 0 }, antigravity: { text: moves({ label: 'Reply yes', kind: 'write', text: 'Yes' }), code: 0 } }
    await runClonePredict()
    expect(H.ran).toEqual(['codex', 'claude', 'antigravity'])
    expect(H.present.mock.calls[0][0].backend).toBe('antigravity')
    expect(H.fail).not.toHaveBeenCalled()
  })

  it('never tries an AI that is not installed or a paid one I did not pick', async () => {
    H.installed = ['codex']
    await runClonePredict()
    expect(H.ran).toEqual(['codex'])
  })

  it('says why when all of them fail, and can be asked again', async () => {
    H.installed = ['codex']
    H.replies = { codex: { text: 'usage limit reached', code: 1 } }
    await runClonePredict()
    expect(H.fail).toHaveBeenCalledWith(expect.any(String), 'usage limit reached')
    H.replies = { codex: { text: moves({ label: 'Go', instruction: 'go' }), code: 0 } }
    await runClonePredict()
    expect(H.present).toHaveBeenCalledTimes(1)
  })

  it('words to paste are only ever pasted, the rest are run, at most three and none empty', async () => {
    H.replies = {
      codex: {
        text: moves(
          { label: 'Reply', kind: 'write', mode: 'act', text: ' On it ', instruction: 'reply' },
          { label: '', instruction: 'x' },
          { label: 'Ask why', kind: 'run', mode: 'ask', instruction: 'Why?' },
          { label: 'Empty write', kind: 'write', text: ' ', instruction: 'do it' },
          { label: 'Fourth', instruction: 'no' }
        ),
        code: 0
      }
    }
    await runClonePredict()
    expect(shown()).toEqual([
      { label: 'Reply', kind: 'write', mode: 'rewrite', text: 'On it', instruction: 'reply' },
      { label: 'Ask why', kind: 'run', mode: 'ask', instruction: 'Why?' },
      { label: 'Empty write', kind: 'run', mode: 'act', instruction: 'do it' }
    ])
  })
})
