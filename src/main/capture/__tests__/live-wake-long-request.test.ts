import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ heard: '', draft: '', ask: vi.fn(), noop: vi.fn() }))

vi.mock('../../companion-window', () => ({ sendCompanionStageEvent: vi.fn(), sendToCompanion: vi.fn(), isCompanionMicPaused: () => false }))
vi.mock('../../talk/talk-turn', () => ({
  recordTalkTurn: () => {},
  runTalk: async (_id: string, text: string, start: { events: { runOnComputer: (t: string, s: string) => Promise<unknown> } }) => {
    await start.events.runOnComputer(text, 'computer-chat')
    return { kind: 'computer', ok: true, reply: '', target: '', sessionId: 'computer-chat' }
  }
}))
vi.mock('../../companion-orchestrator', () => ({
  runCompanionAskTurn: async (text: string, sessionId: string) => ({ answeredBy: { backend: 'claude', model: 'm', label: 'm' }, ...(await h.ask(text, sessionId)) }),
  speakCompanionReply: async () => ({ audio: null, mimeType: '' }),
  abortCompanionTurn: () => {}
}))
vi.mock('../segmented-listen', () => ({
  transcribeSegment: async () => ({ ok: true, text: h.heard, wordCount: h.heard.split(' ').length }),
  transcribeDraftSegment: async () => h.draft
}))
vi.mock('../../actions/engine', () => ({
  takeVoiceLane: () => null,
  planVoiceTurn: async () => null, proposeActions: async () => null, runProposal: vi.fn(), expireProposals: vi.fn(), primeActions: vi.fn() }))
vi.mock('../../actions/capabilities/system', () => ({ quickOpenApp: async () => null, SCREEN_ACTION_ID: 'system.screen' }))
vi.mock('../../actions/decide-transport', () => ({ warmJev: () => {}, takeJevInputTokens: () => 0 }))
vi.mock('../../sound-window', () => ({ playSound: vi.fn() }))
vi.mock('../../hideout', () => ({
  runHideoutClause: () => null, isHideoutOpen: () => false, isHideoutPaused: () => false, recordHideoutTurn: vi.fn(), runHideoutTurn: async () => null, setHideoutWords: vi.fn(), showHideoutTurn: vi.fn() }))
vi.mock('../../audio/tts', () => ({ speak: async () => ({ audio: null, mimeType: '' }), warmVoice: () => {} }))

import { CONFIG } from '../../../shared/config'
import { runLiveDraft, runLiveTurn, setLiveSession } from '../live-listen'

const REQUEST =
  "Can you open ChatGPT? I want to ask, let's say I have this strategy of I wanna short let's say Facebook or Meta because I believe I can build a better alternative and I wanna know how shorting works"
const WAV = new Uint8Array([1])
const SILENCE_MS = 700
const FRAME_MS = 32

type Speech = { startMs: number; endMs: number }

function speechIn(wavPath: string): Speech[] {
  const buf = readFileSync(wavPath)
  const at = buf.indexOf('data') + 8
  const pcm = new Int16Array(buf.buffer, buf.byteOffset + at, Math.floor((buf.length - at) / 2))
  const per = (16000 * FRAME_MS) / 1000
  const out: Speech[] = []
  let open: Speech | null = null
  for (let i = 0; i + per <= pcm.length; i += per) {
    let sum = 0
    for (let j = i; j < i + per; j++) sum += (pcm[j] / 32768) ** 2
    const t = (i / 16000) * 1000
    if (Math.sqrt(sum / per) > 0.01) {
      if (!open) open = { startMs: t, endMs: t + FRAME_MS }
      else open.endMs = t + FRAME_MS
    } else if (open && t - open.endMs >= SILENCE_MS) {
      out.push(open)
      open = null
    }
  }
  if (open) out.push(open)
  return out
}

async function replay(speech: Speech[], log: (line: string) => void) {
  const t0 = Date.now()
  const at = (ms: number) => vi.setSystemTime(t0 + ms)
  const stamp = (ms: number) => `t=${(ms / 1000).toFixed(2)}s`
  const results = []
  for (const [i, s] of speech.entries()) {
    const text = i === 0 ? 'Hey Mighty' : REQUEST
    const words = text.split(' ')
    const draftsAddressed: boolean[] = []
    for (let ms = s.startMs + CONFIG.COMPANION.DRAFT_EVERY_MS; ms < s.endMs; ms += CONFIG.COMPANION.DRAFT_EVERY_MS) {
      at(ms)
      h.draft = words.slice(0, Math.ceil((words.length * (ms - s.startMs)) / (s.endMs - s.startMs))).join(' ')
      const d = await runLiveDraft(WAV)
      draftsAddressed.push(d.addressed)
    }
    const segmentEnd = s.endMs + SILENCE_MS
    at(segmentEnd)
    h.heard = text
    const r = await runLiveTurn(WAV)
    log(`${stamp(s.startMs)} speech start | ${stamp(s.endMs)} last word | ${stamp(segmentEnd)} segment closed (+${SILENCE_MS}ms silence)`)
    log(`  drafts=${draftsAddressed.length} addressed=${draftsAddressed.filter(Boolean).length} route=${r.ok ? 'sent' : `ignored:${r.error}`} words=${r.transcript.split(' ').length}`)
    results.push({ draftsAddressed, result: r })
  }
  return results
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 3_600_000)
  setLiveSession(undefined)
  h.ask.mockReset()
  h.ask.mockResolvedValue({ ok: true, reply: 'Sure.', sessionId: 's1' })
})

afterEach(() => vi.useRealTimers())

describe('Hey Mighty, pause, then a long request', () => {
  it('keeps the window open for a 20s request that starts 1.5s after the name and sends it whole', async () => {
    const lines: string[] = []
    const [, req] = await replay([{ startMs: 0, endMs: 600 }, { startMs: 2100, endMs: 22_100 }], (l) => lines.push(l))
    console.log(lines.join('\n'))
    expect(req.draftsAddressed.every(Boolean)).toBe(true)
    expect(req.result).toMatchObject({ ok: true })
    expect(h.ask).toHaveBeenCalledWith(REQUEST, expect.anything())
  })

  it.runIf(!!process.env.HEY_MIGHTY_WAV)('replays a recorded clip', async () => {
    const speech = speechIn(process.env.HEY_MIGHTY_WAV as string)
    const lines: string[] = [`clip ${process.env.HEY_MIGHTY_WAV} segments=${speech.length}`]
    const results = await replay(speech, (l) => lines.push(l))
    console.log(lines.join('\n'))
    expect(speech.length).toBe(2)
    expect(results[1].draftsAddressed.every(Boolean)).toBe(true)
    expect(results[1].result).toMatchObject({ ok: true })
    expect(h.ask).toHaveBeenCalledWith(REQUEST, expect.anything())
  })
})
