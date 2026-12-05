import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../personal-model', () => ({ slotValueBoost: () => 1 }))

import type { ActionDefinition } from '../../../shared/action-engine'
import { buildPlanQuestions, parsePlanAnswers, rememberVoiceTurn } from '../decide'

const APPS = ['Spotify', 'Slack', 'Notes', 'Safari', 'Music'].map((v) => ({ value: v, label: v }))
const appSlot = { kind: 'choice' as const, key: 'app', label: 'App', ask: 'Which app?', options: APPS, namesThing: true as const }
const def = (id: string, slots: ActionDefinition['slots']): ActionDefinition =>
  ({ id, capabilityId: 'system', title: id, when: id, icon: 'app-window', runKind: 'builtin', safety: 'safe', triggers: ['voice'], slots, run: async () => ({ ok: true, line: '' }) }) as ActionDefinition
const OPEN = def('system.openApp', [appSlot])
const QUIT = def('system.quitApp', [appSlot])
const VOLUME = def('system.setVolume', [{ kind: 'score', key: 'level', label: 'Level', ask: 'How loud?', min: 0, max: 100, unit: '%' }])
const HIDEOUT = def('system.hideout', [{ kind: 'choice', key: 'command', label: 'Command', ask: 'What?', options: [{ value: 'open', label: 'Open' }, { value: 'external', label: 'External' }] }])
const ACTIONS = [OPEN, QUIT, VOLUME, HIDEOUT]

const step = (n: number, choice: string, confidence = 0.9) => ({ [`step${n}`]: { choice, confidence } })
const slot = (n: number, actionId: string, key: string, choice: string) => ({ [`s${n}__slot__${actionId}__${key}`]: { choice, confidence: 0.9 } })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-12-05T12:00:00Z'))
  rememberVoiceTurn('', '')
  vi.advanceTimersByTime(11 * 60_000)
})
afterEach(() => vi.useRealTimers())

describe('parsePlanAnswers splits one sentence into ordered steps', () => {
  it('"open Spotify and play some jazz while you also open Hideout and put it on my external monitor" -> four steps in order', () => {
    const said = 'open Spotify and play some jazz while you also open Hideout and put it on my external monitor'
    const answers = {
      ...step(1, 'system.openApp'),
      ...slot(1, 'system.openApp', 'app', 'Spotify'),
      ...step(2, 'web'),
      ...step(3, 'system.hideout'),
      ...slot(3, 'system.hideout', 'command', 'open'),
      ...step(4, 'system.hideout'),
      ...slot(4, 'system.hideout', 'command', 'external')
    }
    expect(parsePlanAnswers(ACTIONS, answers, said)).toEqual([
      { kind: 'action', actionId: 'system.openApp', slots: { app: 'Spotify' }, confidence: 0.9 },
      { kind: 'web', confidence: 0.9 },
      { kind: 'action', actionId: 'system.hideout', slots: { command: 'open' }, confidence: 0.9 },
      { kind: 'action', actionId: 'system.hideout', slots: { command: 'external' }, confidence: 0.9 }
    ])
  })

  it('stops at the first "none" even if later steps were answered', () => {
    const answers = { ...step(1, 'answer'), ...step(2, 'none'), ...step(3, 'agent') }
    expect(parsePlanAnswers(ACTIONS, answers, 'what time is it').map((s) => s.kind)).toEqual(['answer'])
  })

  it('stops at an action id that was never offered', () => {
    const answers = { ...step(1, 'agent'), ...step(2, 'system.formatDisk'), ...step(3, 'answer') }
    expect(parsePlanAnswers(ACTIONS, answers, 'x').map((s) => s.kind)).toEqual(['agent'])
  })

  it('never returns more than 4 steps', () => {
    const answers = { ...step(1, 'answer'), ...step(2, 'agent'), ...step(3, 'web'), ...step(4, 'answer'), ...step(5, 'agent') }
    expect(parsePlanAnswers(ACTIONS, answers, 'x')).toHaveLength(4)
  })

  it('missing answers mean no steps', () => {
    expect(parsePlanAnswers(ACTIONS, {}, 'open Slack')).toEqual([])
  })

  it('a slot value that was not on the offered list is dropped', () => {
    const answers = { ...step(1, 'system.openApp'), ...slot(1, 'system.openApp', 'app', 'Photoshop') }
    expect(parsePlanAnswers(ACTIONS, answers, 'open Photoshop')[0]).toMatchObject({ slots: {} })
  })

  it('scores map back onto the slot range (level 3 of 0..4 on 0-100% = 75)', () => {
    const answers2 = { ...step(1, 'system.setVolume'), 's1__slot__system.setVolume__level': { score: 3 } }
    expect(parsePlanAnswers(ACTIONS, answers2, 'volume to 75')[0]).toMatchObject({ slots: { level: 75 } })
  })
})

describe('repeated steps', () => {
  const twice = (confidence: number) => ({
    ...step(1, 'system.openApp', confidence),
    ...slot(1, 'system.openApp', 'app', 'Slack'),
    ...step(2, 'system.openApp', confidence),
    ...slot(2, 'system.openApp', 'app', 'Slack')
  })

  it('an unsure duplicate of the step before is dropped', () => {
    expect(parsePlanAnswers(ACTIONS, twice(0.6), 'open Slack')).toHaveLength(1)
  })

  it('a sure duplicate (0.8+) is kept, as the user may really have said it twice', () => {
    expect(parsePlanAnswers(ACTIONS, twice(0.8), 'open Slack and open Slack')).toHaveLength(2)
  })

  it('same action with a different app is not a duplicate', () => {
    const answers = { ...twice(0.6), ...slot(2, 'system.openApp', 'app', 'Notes') }
    expect(parsePlanAnswers(ACTIONS, answers, 'open Slack and Notes')).toHaveLength(2)
  })
})

describe('an app the user never named runs with zero confidence', () => {
  it('"open Slack" answered with Spotify -> confidence 0, so it will not run alone', () => {
    const answers = { ...step(1, 'system.openApp'), ...slot(1, 'system.openApp', 'app', 'Spotify') }
    expect(parsePlanAnswers(ACTIONS, answers, 'open Slack')[0]).toMatchObject({ slots: { app: 'Spotify' }, confidence: 0 })
  })

  it('"close it" with no previous turn and the front app picked -> confidence 0', () => {
    const answers = { ...step(1, 'system.quitApp'), ...slot(1, 'system.quitApp', 'app', 'Safari') }
    expect(parsePlanAnswers(ACTIONS, answers, 'close it')[0]).toMatchObject({ slots: { app: 'Safari' }, confidence: 0 })
  })
})

describe('"it" means what the previous turn acted on (within 10 minutes)', () => {
  const closeIt = { ...step(1, 'system.quitApp'), ...slot(1, 'system.quitApp', 'app', 'Safari') }

  it('"close it" after "open Spotify" closes Spotify, not the front app', () => {
    rememberVoiceTurn('open Spotify', 'Opened Spotify.')
    vi.advanceTimersByTime(30_000)
    expect(parsePlanAnswers(ACTIONS, closeIt, 'close it')[0]).toEqual({ kind: 'action', actionId: 'system.quitApp', slots: { app: 'Spotify' }, confidence: 0.9 })
  })

  it('the model already naming the previous app keeps full confidence', () => {
    rememberVoiceTurn('open Spotify', 'Opened Spotify.')
    const answers = { ...step(1, 'system.quitApp'), ...slot(1, 'system.quitApp', 'app', 'Spotify') }
    expect(parsePlanAnswers(ACTIONS, answers, 'quit that')[0]).toMatchObject({ slots: { app: 'Spotify' }, confidence: 0.9 })
  })

  it('an app named in this sentence wins over the previous turn', () => {
    rememberVoiceTurn('open Spotify', 'Opened Spotify.')
    const answers = { ...step(1, 'system.quitApp'), ...slot(1, 'system.quitApp', 'app', 'Notes') }
    expect(parsePlanAnswers(ACTIONS, answers, 'close Notes, it is slow')[0]).toMatchObject({ slots: { app: 'Notes' }, confidence: 0.9 })
  })

  it('after 10 minutes the previous turn is forgotten', () => {
    rememberVoiceTurn('open Spotify', 'Opened Spotify.')
    vi.advanceTimersByTime(10 * 60_000)
    expect(parsePlanAnswers(ACTIONS, closeIt, 'close it')[0]).toMatchObject({ slots: { app: 'Safari' }, confidence: 0 })
  })

  it('no pronoun -> the previous turn is not consulted', () => {
    rememberVoiceTurn('open Spotify', 'Opened Spotify.')
    expect(parsePlanAnswers(ACTIONS, closeIt, 'close Safari')[0]).toMatchObject({ slots: { app: 'Safari' }, confidence: 0.9 })
  })
})

describe('buildPlanQuestions', () => {
  const ctx = { frontApp: 'Safari', bundleId: '', windowTitle: '', urlHost: '', hasSelection: false, selectionText: '', selectionKind: 'none' } as never

  it('splits the transcript into rough parts on and / then / also / while you / commas', () => {
    const { state } = buildPlanQuestions(ACTIONS, ctx, 'open Spotify and play some jazz while you also open Hideout, then put it on my external monitor')
    expect(state.parts).toEqual(['open Spotify', 'play some jazz', 'open Hideout', 'put it on my external monitor'])
  })

  it('asks for 4 steps plus the lane, each step offering answer / web / agent / none', () => {
    const { questions } = buildPlanQuestions(ACTIONS, ctx, 'open Slack')
    expect(Object.keys(questions).filter((k) => /^step\d$/.test(k))).toEqual(['step1', 'step2', 'step3', 'step4'])
    expect(Object.keys((questions.step1 as { criteria: object }).criteria)).toEqual(expect.arrayContaining(['none', 'answer', 'web', 'agent', 'system.openApp']))
    expect(questions.lane).toBeDefined()
  })

  it('carries the previous turn only while it is under 10 minutes old', () => {
    rememberVoiceTurn('open Spotify', 'Opened Spotify.')
    expect(buildPlanQuestions(ACTIONS, ctx, 'close it').state.previous_turn).toEqual({ said: 'open Spotify', did: 'Opened Spotify.', seconds_ago: 0 })
    vi.advanceTimersByTime(10 * 60_000)
    expect(buildPlanQuestions(ACTIONS, ctx, 'close it').state.previous_turn).toBeUndefined()
  })
})
