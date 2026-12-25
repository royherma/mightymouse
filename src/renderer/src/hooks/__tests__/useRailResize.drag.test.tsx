// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { getRailDragging, useRailResize, type RailResize } from '../useRailResize'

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

const mounted: { root: Root; host: HTMLDivElement }[] = []

afterEach(() => {
  for (const m of mounted.splice(0)) {
    act(() => m.root.unmount())
    m.host.remove()
  }
  store.clear()
})

function mountGrip(): {
  box: { current: RailResize | null }
  grip: HTMLDivElement
  unmount: () => void
} {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.appendChild(host)
  const box: { current: RailResize | null } = { current: null }

  function Probe(): JSX.Element {
    const sheetRef = useRef<HTMLDivElement>(null)
    const rail = useRailResize(sheetRef)
    box.current = rail
    return (
      <div ref={sheetRef} data-testid="sheet">
        <div data-testid="grip" {...rail.gripProps} />
      </div>
    )
  }

  const root = createRoot(host)
  act(() => root.render(<Probe />))
  const sheet = host.querySelector('[data-testid="sheet"]') as HTMLDivElement
  sheet.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  const grip = host.querySelector('[data-testid="grip"]') as HTMLDivElement
  const entry = { root, host }
  mounted.push(entry)
  return {
    box,
    grip,
    unmount: () => {
      const idx = mounted.indexOf(entry)
      if (idx >= 0) mounted.splice(idx, 1)
      act(() => root.unmount())
      host.remove()
    }
  }
}

describe('useRailResize drag focus/capture', () => {
  it('captures pointer and survives transient window blur during drag', () => {
    const { box, grip } = mountGrip()
    let captured: number | null = null
    grip.setPointerCapture = vi.fn((id: number) => {
      captured = id
    })
    grip.hasPointerCapture = vi.fn((id: number) => captured === id)
    grip.releasePointerCapture = vi.fn((id: number) => {
      if (captured === id) captured = null
    })

    act(() => {
      grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 7, clientX: 800 }))
    })
    expect(grip.setPointerCapture).toHaveBeenCalledWith(7)
    expect(getRailDragging()).toBe(true)
    expect(box.current?.dragging).toBe(true)

    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(getRailDragging()).toBe(true)
    expect(box.current?.dragging).toBe(true)

    act(() => {
      grip.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: 700 }))
    })
    expect(box.current?.width).toBe(500)

    act(() => {
      grip.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: 700 }))
    })
    expect(getRailDragging()).toBe(false)
    expect(box.current?.dragging).toBe(false)
    expect(grip.releasePointerCapture).toHaveBeenCalledWith(7)
  })

  it('cleans up railDragging if unmounted mid-drag', () => {
    const { grip, unmount } = mountGrip()
    grip.setPointerCapture = vi.fn()
    grip.hasPointerCapture = vi.fn(() => false)
    grip.releasePointerCapture = vi.fn()

    act(() => {
      grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: 800 }))
    })
    expect(getRailDragging()).toBe(true)

    unmount()
    expect(getRailDragging()).toBe(false)
  })
})
