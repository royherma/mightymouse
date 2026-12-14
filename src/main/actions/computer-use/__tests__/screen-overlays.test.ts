import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AxElement } from '../../capabilities/ui-rank'

const world = vi.hoisted(() => ({ elements: [] as unknown[] }))

vi.mock('../../capabilities/ui-dump', () => ({ dumpElements: async () => world.elements }))
vi.mock('../../../platform', () => ({
  context: {
    readFrontmostScreen: async () => ({
      bundleId: 'com.google.Chrome',
      appName: 'Google Chrome',
      title: 'Settings - Microsoft Clarity',
      url: 'https://clarity.microsoft.com/projects'
    })
  }
}))

import {
  describeItem,
  isReadOnlyGoal,
  observeScreen,
  summarizeObservation,
  type Observation
} from '../observe'
import { offeredKinds } from '../step-decide'

const PRESS = ['AXPress']

function el(role: string, label: string, extra: Partial<AxElement> = {}): AxElement {
  return { role, label, actions: PRESS, ...extra }
}

const dialogField = (label: string, value = ''): AxElement =>
  el('AXTextField', label, { inDialog: true, actions: [], ...(value ? { value } : {}) })

function clarityDialog(industry: string): AxElement[] {
  return [
    el('AXLink', 'Sign out'),
    el('AXButton', 'Home'),
    dialogField('Name', 'Nimbus'),
    dialogField('URL', 'https://nimbus.com'),
    el('AXComboBox', 'Website industry', { inDialog: true, value: industry }),
    el('AXButton', 'Add new project', { inDialog: true }),
    el('AXButton', 'Cancel', { inDialog: true })
  ]
}

const POPUP: AxElement[] = [
  el('AXStaticText', 'Adult & Gambling', { popup: true }),
  el('AXStaticText', 'Technology & Telecommunications', { popup: true }),
  el('AXStaticText', 'Other', { popup: true })
]

const labels = (items: { label: string }[]): string[] => items.map((i) => i.label)

async function observe(elements: AxElement[], goal = 'pick industry Other'): Promise<Observation> {
  world.elements = elements
  return observeScreen(goal, [])
}

beforeEach(() => {
  world.elements = []
})

describe('popup lists that open outside the dialog (Clarity New project)', () => {
  it('offers only the popup options, and says a popup is open', async () => {
    const seen = await observe([...POPUP, ...clarityDialog('Select one')])

    expect(seen.popupOpen).toBe(true)
    expect(labels(seen.pressables).sort()).toEqual(
      ['Adult & Gambling', 'Other', 'Technology & Telecommunications'].sort()
    )
    expect(seen.fields).toEqual([])
    expect(describeItem(seen.pressables[0])).toMatch(/^option: /)
  })

  it('never offers a control behind the open modal', async () => {
    const seen = await observe(clarityDialog('Select one'))

    expect(seen.modalOpen).toBe(true)
    expect(seen.popupOpen).toBe(false)
    expect(labels(seen.pressables)).not.toContain('Home')
    expect(labels(seen.pressables)).not.toContain('Sign out')
    expect(labels(seen.pressables)).toEqual(
      expect.arrayContaining(['Website industry', 'Add new project'])
    )
  })

  it('offers the whole page when nothing is open', async () => {
    const seen = await observe([el('AXButton', 'Home'), el('AXLink', 'Sign out')])

    expect(seen.popupOpen).toBe(false)
    expect(seen.modalOpen).toBe(false)
    expect(labels(seen.pressables)).toEqual(expect.arrayContaining(['Home', 'Sign out']))
  })

  it('lists the dropdown as something to press, not only a search field', async () => {
    const seen = await observe(clarityDialog('Select one'))

    const dropdown = seen.pressables.find((p) => p.label === 'Website industry')
    expect(dropdown).toBeDefined()
    expect(describeItem(dropdown!)).toContain('dropdown')
    expect(describeItem(dropdown!)).toContain('(now: Select one)')
  })

  it('removes scrolling, sites and typing from the choices while a popup is open', async () => {
    const seen = await observe([...POPUP, ...clarityDialog('Select one')])
    const kinds = offeredKinds(seen, {
      step: 2,
      lastKind: 'click',
      lastKindRun: 1,
      scrollsUsed: 0,
      hasSelection: false
    })

    expect(kinds).toEqual(['click', 'key', 'wait', 'done', 'yours', 'stuck'])
  })
})

describe('what the change detector compares', () => {
  it('changes when a popup opens even though the dialog labels are the same', async () => {
    const closed = await observe(clarityDialog('Select one'))
    const open = await observe([...POPUP, ...clarityDialog('Select one')])

    expect(open.fingerprint).not.toBe(closed.fingerprint)
  })

  it('changes when a field value changes with every label the same', async () => {
    const before = await observe(clarityDialog('Select one'))
    const after = await observe(clarityDialog('Other'))

    expect(after.fingerprint).not.toBe(before.fingerprint)
  })

  it('stays equal when nothing moved', async () => {
    const a = await observe(clarityDialog('Select one'))
    const b = await observe(clarityDialog('Select one'))

    expect(b.fingerprint).toBe(a.fingerprint)
  })
})

describe('fields that already hold their value', () => {
  it('shows what a field holds so the decision can move on', async () => {
    const seen = await observe(clarityDialog('Select one'))

    const described = seen.fields.map(describeItem)
    expect(described).toContain('text field: Name (now: Nimbus)')
    expect(described).toContain('text field: URL (now: https://nimbus.com)')
  })
})

describe('extra tabs', () => {
  const screen = (urlHost: string): Observation =>
    ({ popupOpen: false, modalOpen: false, urlHost, pressables: [], fields: [], offscreen: [] }) as unknown as Observation
  const progress = (opened: ('site' | 'search')[]): Parameters<typeof offeredKinds>[1] => ({
    step: 3,
    lastKind: 'type',
    lastKindRun: 1,
    scrollsUsed: 0,
    hasSelection: false,
    opened
  })

  it('offers opening a website only once per run', () => {
    expect(offeredKinds(screen('clarity.microsoft.com'), progress([]))).toContain('site')
    const after = offeredKinds(screen('clarity.microsoft.com'), progress(['site']))
    expect(after).not.toContain('site')
    expect(after).toContain('search')
  })
})

describe('read-only goals', () => {
  it('recognises goals that forbid acting', () => {
    expect(isReadOnlyGoal('report everything on the page, do not click')).toBe(true)
    expect(isReadOnlyGoal("what's on the screen")).toBe(true)
    expect(isReadOnlyGoal('click Add new project')).toBe(false)
  })

  it('summarises the dialog, fields and options', async () => {
    const summary = summarizeObservation(await observe([...POPUP, ...clarityDialog('Select one')]))

    expect(summary).toContain('A popup list is open')
    expect(summary).toContain('option: Other')
  })
})
