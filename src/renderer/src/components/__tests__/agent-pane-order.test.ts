// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.hoisted(() => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: () => null,
    get length() {
      return data.size
    }
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
})
import { AgentProjectTable } from '../AgentProjectTable'
import type { SessionPriorityState } from '../../hooks/useSessionPriority'
import { sessionRow } from '../../../../shared/relay-status'
import type { AgentRelaySessionInfo } from '../../../../shared/types'
import type { AgentGroup } from '../AgentProjectList'

const ROOT = '/repo'
const T0 = new Date(2026, 11, 11, 9, 0).getTime()
const MIN = 60_000

type GroupBy = 'started' | 'project' | 'stopped'
type Fake = { label: string; dir: string; since: number; busySince?: number; lastTurnEndedAt?: number }

const priority: SessionPriorityState = {
  rows: new Map(),
  busy: false,
  failed: false,
  result: null,
  changed: false,
  old: false,
  rank: async () => {},
  clear: () => {},
  roster: null,
  sharedFor: () => undefined
}

let root: Root | null = null
let host: HTMLDivElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  localStorage.clear()
})

function groupOf(fakes: Fake[], now: number): AgentGroup {
  const entries = fakes.map((f) => {
    const session: AgentRelaySessionInfo = {
      label: f.label,
      stated: f.label,
      tldr: f.label,
      sessionId: `id-${f.label}`,
      cwd: `${ROOT}/${f.dir}`,
      since: f.since,
      busySince: f.busySince,
      lastTurnEndedAt: f.lastTurnEndedAt
    }
    return { session, row: sessionRow(session, now), activity: { total: 1, waiting: 0, medianReplyMs: null } }
  })
  return { id: 'p', name: 'repo', repoFolder: ROOT, entries, alerts: 0 }
}

function paneOrder(fakes: Fake[], groupBy: GroupBy, now: number): string[] {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.setItem('mm.agent-project.view.v1', 'panes')
  localStorage.setItem('mm.agent-project.group-by-per-project.v1', JSON.stringify({ p: groupBy }))
  if (!host) {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  }
  act(() =>
    root!.render(
      createElement(AgentProjectTable, {
        groups: [groupOf(fakes, now)],
        title: 'repo',
        now,
        priority,
        onSettings: () => {},
        onPick: () => {},
        onBack: () => {},
        renderPane: (s: AgentRelaySessionInfo) => createElement('i', { 'data-pane': s.label })
      })
    )
  )
  const tabs = [...host.querySelectorAll('[role="tab"]')]
  const seen: string[] = []
  for (const tab of tabs.length ? tabs : [null]) {
    if (tab) act(() => (tab as HTMLElement).click())
    for (const el of host.querySelectorAll('[data-pane]')) {
      const label = (el as HTMLElement).dataset.pane!
      if (!seen.includes(label)) seen.push(label)
    }
  }
  return seen
}

const start: Fake[] = [
  { label: 'web-a', dir: 'web', since: T0 },
  { label: 'portal-a', dir: 'portal', since: T0 + 1 * MIN },
  { label: 'portal-b', dir: 'portal', since: T0 + 2 * MIN },
  { label: 'web-b', dir: 'web', since: T0 + 3 * MIN }
]

function afterTurns(now: number): Fake[] {
  return start.map((f, i) =>
    i % 2 === 0 ? { ...f, lastTurnEndedAt: now - (i + 1) * 1000 } : { ...f, busySince: now - (i + 1) * 1000 }
  )
}

describe('pane order', () => {
  for (const groupBy of ['started', 'project'] as GroupBy[]) {
    it(`${groupBy}: finishing turns and changing status never moves a pane`, () => {
      const before = paneOrder(start, groupBy, T0 + 5 * MIN)
      const after = paneOrder(afterTurns(T0 + 6 * MIN), groupBy, T0 + 6 * MIN)
      expect(before).toHaveLength(4)
      expect(after).toEqual(before)
    })
  }

  it('project: a new agent starting does not reorder the panes already there', () => {
    const now = T0 + 10 * MIN
    const two = start.slice(0, 2)
    const before = paneOrder(two, 'project', now)
    const after = paneOrder([...two, { label: 'web-new', dir: 'web', since: T0 + 9 * MIN }], 'project', now)
    expect(before).toHaveLength(2)
    expect(after.filter((l) => l !== 'web-new')).toEqual(before)
  })

  it('stopped: the agent that just finished a turn moves to the front', () => {
    const now = T0 + 20 * MIN
    const ended = start.map((f, i) => ({ ...f, lastTurnEndedAt: T0 + 10 * MIN + i * 1000 }))
    const before = paneOrder(ended, 'stopped', now)
    const later = ended.map((f) => (f.label === 'web-a' ? { ...f, lastTurnEndedAt: now - 1000 } : f))
    const after = paneOrder(later, 'stopped', now)
    expect(before[0]).not.toBe('web-a')
    expect(after[0]).toBe('web-a')
  })
})
