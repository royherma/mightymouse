import { describe, expect, it } from 'vitest'
import { HIDEOUT_FULL, planHideout, type HideoutWorld } from '../hideout'

const open: HideoutWorld = { open: true, paused: false, projects: ['mighty-mouse'], stuck: null, asks: [], focus: null, place: { ...HIDEOUT_FULL } }

describe('asking to keep the Hideout open never closes it', () => {
  it.each(['leave the hideout open', 'leave hideout open'])('"%s" does not close', (said) => {
    expect(planHideout(said, open).commands).not.toContainEqual({ kind: 'close' })
  })
})
