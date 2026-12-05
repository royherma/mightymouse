import { describe, expect, it } from 'vitest'
import { HIDEOUT_FULL, planHideout, type HideoutWorld } from '../hideout'

const world = (over: Partial<HideoutWorld> = {}): HideoutWorld => ({
  open: true,
  paused: false,
  projects: ['mighty-mouse', 'acme'],
  stuck: null,
  asks: [],
  focus: null,
  place: { ...HIDEOUT_FULL },
  ...over
})
const closedRecently = world({ open: false, justClosed: true })
const closedLongAgo = world({ open: false, justClosed: false })

describe('closing the Hideout with everyday phrases', () => {
  it.each(['hide it', 'close it', 'make it go away', 'put it away', "that's all", 'close it for now', 'hide yourself', 'get rid of it please'])(
    '"%s" closes it',
    (said) => {
      expect(planHideout(said, world())).toEqual({ commands: [{ kind: 'close' }], complete: true })
    }
  )

  it('"leave it open" does not close it', () => {
    expect(planHideout('leave it open', world()).commands).not.toContainEqual({ kind: 'close' })
  })

  it('"close it" does nothing when the Hideout is already closed', () => {
    expect(planHideout('close it', closedRecently).commands).toEqual([])
  })
})

describe('reopening within the 10-minute window', () => {
  it.each(['open it', 'bring it back', 'open it again', 'show me it again', 'reopen', 'put it back up'])('"%s" reopens it right after closing', (said) => {
    expect(planHideout(said, closedRecently)).toEqual({ commands: [{ kind: 'open' }], complete: true })
  })

  it.each(['open it', 'bring it back'])('"%s" does nothing once the window has passed', (said) => {
    expect(planHideout(said, closedLongAgo).commands).toEqual([])
  })

  it('naming the Hideout opens it with or without the window', () => {
    expect(planHideout('bring back the hideout', closedLongAgo).commands).toEqual([{ kind: 'open' }])
  })
})

describe('moving the Hideout to another screen', () => {
  it('"open hideout and put it on my external screen" does both, in order', () => {
    expect(planHideout('open hideout and put it on my external screen', world({ open: false }))).toEqual({
      commands: [{ kind: 'open' }, { kind: 'screen', which: 'external' }],
      complete: true
    })
  })

  it('"open hideout on my external monitor" in one clause still does both', () => {
    expect(planHideout('open hideout on my external monitor', world({ open: false })).commands).toEqual([
      { kind: 'open' },
      { kind: 'screen', which: 'external' }
    ])
  })

  it.each([
    ['put it on my external monitor', 'external'],
    ['throw it on the other monitor', 'other'],
    ['move it to my second screen', 'other'],
    ['move it to my laptop screen', 'laptop'],
    ['put it on the built in display', 'laptop'],
    ['main screen please', 'laptop']
  ])('"%s" -> %s', (said, which) => {
    expect(planHideout(said, world()).commands).toEqual([{ kind: 'screen', which }])
  })

  it('a screen move is ignored while the Hideout is paused or closed', () => {
    expect(planHideout('put it on my external monitor', world({ paused: true })).commands).toEqual([])
    expect(planHideout('put it on my external monitor', world({ open: false })).commands).toEqual([])
  })
})

describe('Hideout steps inside a longer sentence', () => {
  it('earlier non-Hideout steps are not swallowed into "open hideout"', () => {
    const plan = planHideout('open Spotify and play some jazz while you also open Hideout and put it on my external monitor', world({ open: false }))
    expect(plan.commands).toEqual([{ kind: 'open' }, { kind: 'screen', which: 'external' }])
    expect(plan.complete).toBe(false)
  })

  it('"open hideout and open Slack" opens the Hideout and reports Slack as not a project', () => {
    expect(planHideout('open hideout and open Slack', world({ open: false })).commands).toEqual([
      { kind: 'open' },
      { kind: 'noProject', name: 'slack' }
    ])
  })
})
