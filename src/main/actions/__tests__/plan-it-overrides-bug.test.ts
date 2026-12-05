import { describe, expect, it, vi } from 'vitest'

vi.mock('../personal-model', () => ({ slotValueBoost: () => 1 }))

import type { ActionDefinition } from '../../../shared/action-engine'
import { parsePlanAnswers, rememberVoiceTurn } from '../decide'

const APPS = ['Notes', 'Safari', 'Slack', 'Spotify'].map((v) => ({ value: v, label: v }))
const OPEN = {
  id: 'system.openApp',
  capabilityId: 'system',
  title: 'Open app',
  when: '',
  icon: 'app-window',
  runKind: 'builtin',
  safety: 'safe',
  triggers: ['voice'],
  slots: [{ kind: 'choice', key: 'app', label: 'App', ask: 'Which app?', options: APPS, namesThing: true }],
  run: async () => ({ ok: true, line: '' })
} as unknown as ActionDefinition

describe('"it" never overrides a correct pick from the previous turn', () => {
  it('"open it again" after "close Spotify and open Notes": the model picks Spotify and Spotify opens', () => {
    rememberVoiceTurn('close Spotify and open Notes', 'Closed Spotify. Opened Notes.')
    const answers = {
      step1: { choice: 'system.openApp', confidence: 0.9 },
      's1__slot__system.openApp__app': { choice: 'Spotify', confidence: 0.9 }
    }
    expect(parsePlanAnswers([OPEN], answers, 'open it again')[0]).toMatchObject({ slots: { app: 'Spotify' } })
  })
})
