import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceRoute } from '../voice-routing/route-voice'

const H = vi.hoisted(() => {
  const ipc = new Map<string, (event: unknown, payload: unknown) => void>()
  const toCard: Array<{ channel: string; payload: { runId?: string; status?: string } }> = []
  class FakeWindow {
    destroyed = false
    webContents = { send: (channel: string, payload: never) => void toCard.push({ channel, payload }) }
    once(_event: string, ready: () => void): void {
      ready()
    }
    on = (): void => {}
    loadURL = (): void => {}
    loadFile = (): void => {}
    showInactive = (): void => {}
    hide = (): void => {}
    setContentBounds = (): void => {}
    isDestroyed = (): boolean => this.destroyed
    isFocused = (): boolean => false
    isFocusable = (): boolean => false
    isVisible = (): boolean => true
  }
  return { ipc, toCard, FakeWindow, mode: 'always', routeVoiceNote: vi.fn(), toAgent: vi.fn(), toApp: vi.fn(), newAgent: vi.fn(), paste: vi.fn() }
})

vi.mock('electron', () => ({
  app: { focus: vi.fn() },
  BrowserWindow: H.FakeWindow,
  clipboard: { writeText: vi.fn() },
  ipcMain: { on: (c: string, fn: never) => void H.ipc.set(c, fn), handle: vi.fn() },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1512, height: 900 } }) }
}))
vi.mock('../hud-window', () => ({ hudStackLeftEdge: () => 1200 }))
vi.mock('../platform', () => ({
  chrome: { windowOptions: () => ({}) },
  context: { userFacingFrontmostBundleId: () => '', activateApp: vi.fn(), onFrontmostAppChange: () => () => {} },
  pasteText: H.paste
}))
vi.mock('../store/prefs', () => ({
  PREFS: {
    getVoiceRoutingMode: () => H.mode,
    getVoiceRoutingCardWidth: () => 0,
    getVoiceRoutingAgents: () => true,
    getVoiceRoutingSkills: () => false,
    getVoiceRoutingGoTo: () => false,
    getListenAutoPaste: () => true
  }
}))
vi.mock('../store/settings', () => ({ SETTINGS: { get: () => ({}) } }))
vi.mock('../store/history', () => ({ HISTORY: { readRecent: () => [] } }))
vi.mock('../actions/engine', () => ({ proposeActions: vi.fn(), expireProposals: vi.fn() }))
vi.mock('../actions/decide-transport', () => ({ takeDecideFailure: () => '' }))
vi.mock('../voice-routing/route-voice', () => ({ routeVoiceNote: H.routeVoiceNote }))
vi.mock('../voice-routing/screenshot-attach', () => ({ screenshotThumb: () => '' }))
vi.mock('../voice-routing/deliver', () => ({ deliverToSink: H.toApp }))
vi.mock('../voice-routing/deliver-helper', () => ({ deliverToAgent: H.toAgent, goToAgent: vi.fn() }))
vi.mock('../voice-routing/new-agent-sink', () => ({ defaultCodeUiHarness: () => 'claude', projectRootFor: async (cwd: string) => cwd, startNewAgent: H.newAgent }))
vi.mock('../voice-routing/routing-log', () => ({ appendRoutingOutcome: vi.fn() }))
vi.mock('../voice-routing/enhance', () => ({ chosenText: (_: string, said: string) => said, chosenVariantLabel: () => '', enhanceRoute: vi.fn(), variantText: vi.fn() }))
vi.mock('../mighty/mighty-window', () => ({ showAgentInCodeTab: vi.fn(), takeAgentForCodeTab: vi.fn() }))
vi.mock('../ipc/phone-remote-chat', () => ({ recordOpeningTurn: vi.fn() }))
vi.mock('../voice-routing/screen-context', () => ({ forRanking: () => '', readScreenContext: async () => null }))

import { CHANNELS } from '../../shared/ipc'

type Offer = typeof import('../voice-routing/offer')
type Routing = typeof import('../ipc/voice-routing')

let offer: Offer
let routing: Routing

const helper = (id: string, kind = 'agent'): VoiceRoute['rankedHelpers'][number] =>
  ({ sink: { kind, id, label: id, description: '', project: 'app', cwd: '/app', branch: '', activity: '', session: {} }, percent: 90 }) as never

function ranked(over: Partial<VoiceRoute> = {}): VoiceRoute {
  return {
    ranked: [],
    rankedHelpers: [helper('agent:a'), helper('agent:b')],
    suggestedHelperId: 'agent:a',
    suggestedSinkId: '',
    confidence: 0.9,
    submitNow: false,
    autoSendEligible: true,
    confident: true,
    screenshotPath: '',
    screenHeader: '',
    screen: null,
    latencyMs: 1,
    actionCard: null,
    picks: {},
    ...over
  } as VoiceRoute
}

const speak = (runId: string, said = runId, auto = true): Promise<boolean> => offer.offerVoiceRoute(runId, said, auto, false, auto)
const ui = (channel: string, payload: Record<string, unknown>): void => H.ipc.get(channel)!({}, payload)
const sentToAgents = (): string[] => H.toAgent.mock.calls.map(([, said, sink]) => `${said}>${sink.id}`)

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  H.ipc.clear()
  H.toCard.length = 0
  H.mode = 'always'
  for (const fn of [H.routeVoiceNote, H.toAgent, H.toApp, H.newAgent, H.paste]) fn.mockReset()
  H.routeVoiceNote.mockImplementation(async () => ranked())
  H.toAgent.mockResolvedValue({ ok: true, submitted: true })
  H.toApp.mockResolvedValue({ ok: true, submitted: true })
  H.paste.mockResolvedValue(undefined)
  routing = await import('../ipc/voice-routing')
  offer = await import('../voice-routing/offer')
  routing.registerVoiceRoutingHandlers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('auto-send countdown', () => {
  it('sends once, to the suggested agent, only when the countdown ends', async () => {
    await speak('fix it')
    await vi.advanceTimersByTimeAsync(routing.WATERFALL_GRACE_MS - 1)
    expect(sentToAgents()).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual(['fix it>agent:a'])
    expect(H.paste).not.toHaveBeenCalled()
  })

  it.each([
    ['the match was too weak', { autoSendEligible: false }],
    ['nothing was picked', { suggestedHelperId: '' }]
  ])('never sends by itself when %s', async (_why, over) => {
    H.routeVoiceNote.mockResolvedValue(ranked(over))
    await speak('ship it')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual([])
  })

  it('a normal recording with a perfect match still waits for a click', async () => {
    await speak('fix it', 'fix it', false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual([])
  })

  it.each(['armed', 'paused'])('cancel while %s means it is never sent or pasted', async (state) => {
    await speak('a')
    if (state === 'paused') ui(CHANNELS.voiceRouteGracePause, { runId: 'a' })
    ui(CHANNELS.voiceRouteDismiss, { runId: 'a' })
    ui(CHANNELS.voiceRouteGraceResume, { runId: 'a' })
    ui(CHANNELS.voiceRoutePick, { runId: 'a', sinkId: 'agent:a', mode: 'paste', submit: true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual([])
    expect(H.paste).not.toHaveBeenCalled()
  })

  it('pausing holds it for as long as I like, resuming sends after the time that was left', async () => {
    await speak('a')
    await vi.advanceTimersByTimeAsync(3000)
    ui(CHANNELS.voiceRouteGracePause, { runId: 'a' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual([])
    ui(CHANNELS.voiceRouteGraceResume, { runId: 'a' })
    ui(CHANNELS.voiceRouteGraceResume, { runId: 'a' })
    await vi.advanceTimersByTimeAsync(routing.WATERFALL_GRACE_MS - 3000 - 1)
    expect(sentToAgents()).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual(['a>agent:a'])
  })

  it('picking another agent before the countdown ends sends there and nowhere else', async () => {
    await speak('a')
    ui(CHANNELS.voiceRoutePick, { runId: 'a', sinkId: 'agent:b', mode: 'paste', submit: true })
    ui(CHANNELS.voiceRoutePick, { runId: 'a', sinkId: 'agent:b', mode: 'paste', submit: true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual(['a>agent:b'])
  })

  it('opening Enhance holds the send until I choose', async () => {
    await speak('a')
    ui(CHANNELS.voiceRouteEnhance, { runId: 'a', sinkId: '' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual([])
  })

  it('a new agent I started early that fails is offered again, and the old countdown does not start it again', async () => {
    H.routeVoiceNote.mockResolvedValue(ranked({ rankedHelpers: [helper('new:app', 'new-agent')], suggestedHelperId: 'new:app' }))
    H.newAgent.mockResolvedValue({ ok: false, reason: 'no-terminal', detail: '' })
    await speak('a')
    await vi.advanceTimersByTimeAsync(1000)
    ui(CHANNELS.voiceRoutePick, { runId: 'a', sinkId: 'new:app', mode: 'goto', submit: true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(H.newAgent).toHaveBeenCalledTimes(1)
    expect(H.toCard.findLast((m) => m.channel === CHANNELS.voiceRouteResult)?.payload).toMatchObject({ runId: 'a', ok: false, canPickAgain: true })
  })
})

describe('several recordings at once', () => {
  it('each goes to its own agent, and cancelling one leaves the others', async () => {
    const target: Record<string, string> = { one: 'agent:a', two: 'agent:b', three: 'agent:a' }
    H.routeVoiceNote.mockImplementation(async (runId: string) => ranked({ suggestedHelperId: target[runId] }))
    await speak('one')
    await vi.advanceTimersByTimeAsync(1000)
    await speak('two')
    await speak('three')
    ui(CHANNELS.voiceRouteDismiss, { runId: 'three' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual(['one>agent:a', 'two>agent:b'])
  })

  it('pausing one does not pause the other', async () => {
    await speak('one')
    await speak('two')
    ui(CHANNELS.voiceRouteGracePause, { runId: 'one' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents()).toEqual(['two>agent:a'])
  })

  it('a sixth card pushes out the oldest, which then never sends on its own', async () => {
    for (const id of ['1', '2', '3', '4', '5']) {
      await speak(id)
      ui(CHANNELS.voiceRouteGracePause, { runId: id })
    }
    await speak('6')
    ui(CHANNELS.voiceRouteGraceResume, { runId: '1' })
    ui(CHANNELS.voiceRouteGraceResume, { runId: '2' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sentToAgents().sort()).toEqual(['2>agent:a', '6>agent:a'])
  })

  it('two sends into apps wait for each other, even when the first fails', async () => {
    const order: string[] = []
    H.routeVoiceNote.mockResolvedValue(ranked({ rankedHelpers: [], suggestedHelperId: '', ranked: [{ sink: { id: 'app', appName: 'Notes', label: 'Notes', bundleId: 'x' } as never, percent: 90 }], suggestedSinkId: 'app' }))
    H.toApp.mockImplementation(async (said: string) => {
      order.push(`start ${said}`)
      await new Promise((r) => setTimeout(r, 500))
      order.push(`end ${said}`)
      return { ok: said !== 'one', submitted: false }
    })
    await speak('one')
    await speak('two')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(order).toEqual(['start one', 'end one', 'start two', 'end two'])
  })
})

it('Esc while the card is still matching cancels it: it does not come back and send', async () => {
  let answer: (route: VoiceRoute) => void = () => {}
  H.routeVoiceNote.mockReturnValue(new Promise<VoiceRoute>((resolve) => (answer = resolve)))
  const offered = speak('delete the staging table')
  routing.dismissVoiceRoute('delete the staging table')
  answer(ranked())
  await offered
  await vi.advanceTimersByTimeAsync(60_000)
  expect(sentToAgents()).toEqual([])
})

it('Esc and Enter act on the note I brought to the front, not the newest one', async () => {
  await speak('first')
  await speak('second')
  H.ipc.get('voice-route-resize')!({}, { runId: 'first', height: 200 })
  const { voiceRouteRunId } = await import('../voice-route-window')
  routing.dismissVoiceRoute(voiceRouteRunId())
  await vi.advanceTimersByTimeAsync(60_000)
  expect(sentToAgents()).toEqual(['second>agent:a'])
})
