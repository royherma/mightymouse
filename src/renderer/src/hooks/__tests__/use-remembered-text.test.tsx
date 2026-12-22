// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, type SetStateAction } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useRememberedText } from '../useRememberedText'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v)
  },
  removeItem: (k: string) => {
    store.delete(k)
  },
  clear: () => store.clear()
})

type Box = { text: string; set: (next: SetStateAction<string>) => void }

const mounted: { root: Root; host: HTMLDivElement }[] = []

afterEach(() => {
  for (const m of mounted.splice(0)) {
    act(() => m.root.unmount())
    m.host.remove()
  }
})

function Probe({ k, box, hook = useRememberedText }: { k: string; box: Box; hook?: typeof useRememberedText }): null {
  const [text, set] = hook(k)
  box.text = text
  box.set = set
  return null
}

function mount(k: string, hook?: typeof useRememberedText): { box: Box; unmount: () => void } {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const box: Box = { text: '', set: () => {} }
  act(() => root.render(<Probe k={k} box={box} hook={hook} />))
  const entry = { root, host }
  mounted.push(entry)
  return {
    box,
    unmount: () => {
      act(() => root.unmount())
      mounted.splice(mounted.indexOf(entry), 1)
    }
  }
}

let n = 0
const freshKey = (): string => `draft:/repo-${++n}`

describe('useRememberedText', () => {
  it('a draft typed in a pane comes back when the pane is opened again', () => {
    const key = freshKey()
    const first = mount(key)
    act(() => first.box.set('fix the login'))
    first.unmount()
    expect(mount(key).box.text).toBe('fix the login')
  })

  it('clearing the box after send sticks even when the pane already unmounted', () => {
    const key = freshKey()
    const pane = mount(key)
    act(() => pane.box.set('start a session'))
    pane.unmount()
    pane.box.set('')
    expect(mount(key).box.text).toBe('')
  })

  it('a new value set after unmount is what the next mount shows', () => {
    const key = freshKey()
    const pane = mount(key)
    act(() => pane.box.set('old'))
    pane.unmount()
    pane.box.set('new')
    expect(mount(key).box.text).toBe('new')
  })

  it('an updater function still builds on the current text while mounted', () => {
    const key = freshKey()
    const pane = mount(key)
    act(() => pane.box.set('ab'))
    act(() => pane.box.set((prev) => `${prev}c`))
    expect(pane.box.text).toBe('abc')
    pane.unmount()
    expect(mount(key).box.text).toBe('abc')
  })

  it('typed text survives an app restart, and sent text does not come back', async () => {
    const key = freshKey()
    const sentKey = freshKey()
    const typed = mount(key)
    act(() => typed.box.set('half a message'))
    const sent = mount(sentKey)
    act(() => sent.box.set('sent already'))
    act(() => sent.box.set(''))
    vi.resetModules()
    const relaunched = (await import('../useRememberedText')).useRememberedText
    expect(relaunched).not.toBe(useRememberedText)
    expect(mount(key, relaunched).box.text).toBe('half a message')
    expect(mount(sentKey, relaunched).box.text).toBe('')
  })
})
