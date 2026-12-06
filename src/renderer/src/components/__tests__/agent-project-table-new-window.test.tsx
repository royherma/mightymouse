// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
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

function renderTable(onNewWindow?: () => void): HTMLDivElement {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <AgentProjectTable
        groups={[{ id: 'proj-a', name: 'Project A', entries: [], alerts: 0 }]}
        title="Project A"
        now={Date.now()}
        priority={priority}
        onSettings={() => {}}
        onPick={() => {}}
        onBack={() => {}}
        onNewWindow={onNewWindow}
      />
    )
  )
  return host
}

const newWindowButton = (el: HTMLElement): HTMLButtonElement | undefined =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'New window')

describe('AgentProjectTable New window button', () => {
  it('renders the project page', () => {
    expect(renderTable().textContent).toContain('Project A')
  })

  it('has no New window button when the caller gives no handler', () => {
    expect(newWindowButton(renderTable())).toBeUndefined()
  })

  it('shows a New window button that opens the second window when the caller passes onNewWindow', () => {
    const onNewWindow = vi.fn()
    const button = newWindowButton(renderTable(onNewWindow))
    expect(button).toBeDefined()
    act(() => button!.click())
    expect(onNewWindow).toHaveBeenCalledTimes(1)
  })
})
