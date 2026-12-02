// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useVoiceTurns, STOPPED_REPLY } from '../companion-chat'

type Api = ReturnType<typeof useVoiceTurns>
let api: Api
let host: HTMLDivElement
let root: Root

function Probe(): null {
  api = useVoiceTurns()
  return null
}

const run = (fn: () => void): void => act(fn)
const summary = (): Array<[string, string | undefined, string[]]> => api.turns.map((t) => [t.heard, t.reply, t.steps])

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  run(() => root.render(<Probe />))
})

afterEach(() => {
  run(() => root.unmount())
  host.remove()
})

describe('useVoiceTurns: stop bubbles and repeats', () => {
  it('a bare stop with nothing running leaves no bubble', () => {
    run(() => api.finishTurn({ heard: 'No', reply: STOPPED_REPLY, failed: false }))
    expect(api.turns).toEqual([])
  })

  it('a stop that cut off steps in progress is kept, with those steps', () => {
    run(() => api.addStep('Opening Safari…'))
    run(() => api.finishTurn({ heard: 'stop', reply: STOPPED_REPLY, failed: false }))
    expect(summary()).toEqual([['stop', STOPPED_REPLY, ['Opening Safari…']]])
    expect(api.steps).toEqual([])
  })

  it('the same request with the same reply twice in a row shows once', () => {
    run(() => api.finishTurn({ heard: 'open mail', reply: "Couldn't do that", failed: true }))
    run(() => api.finishTurn({ heard: 'open mail', reply: "Couldn't do that", failed: true }))
    expect(summary()).toEqual([['open mail', "Couldn't do that", []]])
  })

  it('a repeat that did new steps is still shown', () => {
    run(() => api.finishTurn({ heard: 'open mail', reply: 'Done', failed: false }))
    run(() => api.addStep('Clicking Inbox…'))
    run(() => api.finishTurn({ heard: 'open mail', reply: 'Done', failed: false }))
    expect(api.turns).toHaveLength(2)
  })

  it('same words, different reply, both shown', () => {
    run(() => api.finishTurn({ heard: 'open mail', reply: "Couldn't do that", failed: true }))
    run(() => api.finishTurn({ heard: 'open mail', reply: 'Opened Mail', failed: false }))
    expect(api.turns).toHaveLength(2)
  })

  it('a repeat only collapses against the latest bubble, not an older one', () => {
    run(() => api.finishTurn({ heard: 'open mail', reply: 'Opened Mail' }))
    run(() => api.finishTurn({ heard: 'open notes', reply: 'Opened Notes' }))
    run(() => api.finishTurn({ heard: 'open mail', reply: 'Opened Mail' }))
    expect(api.turns.map((t) => t.heard)).toEqual(['open mail', 'open notes', 'open mail'])
  })
})
