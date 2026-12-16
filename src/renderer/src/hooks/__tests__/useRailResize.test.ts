import { afterEach, describe, expect, it } from 'vitest'
import { getRailFocus, setRailFocus, toggleRailFocus } from '../useRailResize'

describe('useRailResize shared focus store', () => {
  afterEach(() => {
    setRailFocus(false)
  })

  it('starts unfocused and toggles cleanly', () => {
    expect(getRailFocus()).toBe(false)
    toggleRailFocus()
    expect(getRailFocus()).toBe(true)
    toggleRailFocus()
    expect(getRailFocus()).toBe(false)
  })

  it('supports explicit setRailFocus', () => {
    setRailFocus(true)
    expect(getRailFocus()).toBe(true)
    setRailFocus(true)
    expect(getRailFocus()).toBe(true)
    setRailFocus(false)
    expect(getRailFocus()).toBe(false)
  })
})
