// @vitest-environment happy-dom
import { act, type JSX } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear()
    }
  })
})
import { ModelMenu } from '../ModelMenu'

const items = ['alpha', 'beta', 'gamma'].map((id) => ({ id, label: id, group: 'g' }))

let root: Root
let host: HTMLDivElement
const picks: string[] = []

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // happy-dom does no layout, so offsetParent is always null there.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[hidden]') ? null : document.body
    }
  })
  picks.length = 0
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  localStorage.clear()
})

function menu(name: string, props: { favorites?: string[]; selectedId?: string; active?: boolean } = {}): JSX.Element {
  return (
    <ModelMenu
      shortcut
      groups={[{ key: 'g', name: 'Group' }]}
      items={items}
      selectedId={props.selectedId ?? 'alpha'}
      onPick={(id: string) => void picks.push(`${name}:${id}`)}
      favorites={props.favorites ?? ['alpha', 'gamma']}
      active={props.active}
      trigger={<span>{name}</span>}
      title={name}
      triggerClassName=""
    />
  )
}
const render = (ui: JSX.Element): void => act(() => root.render(ui))
const press = (init: KeyboardEventInit, target: EventTarget = document.body): void =>
  act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
const cycle = { metaKey: true, code: 'Period', key: '.' }
const openKey = { metaKey: true, code: 'Slash', key: '/' }
const isOpen = (): boolean => document.querySelector('.mm-pick-list') !== null

describe('Cmd+. moves to the next favorite', () => {
  it('skips models that are not favorites and wraps around', () => {
    render(menu('a'))
    press(cycle)
    render(menu('a', { selectedId: 'gamma' }))
    press(cycle)
    expect(picks).toEqual(['a:gamma', 'a:alpha'])
  })

  it('from a model that is not a favorite, goes to the first favorite', () => {
    render(menu('a', { selectedId: 'beta' }))
    press(cycle)
    expect(picks).toEqual(['a:alpha'])
  })

  it.each([['no favorites', []], ['only the current model', ['alpha']]])('with %s it opens the menu', (_n, favorites) => {
    render(menu('a', { favorites }))
    press(cycle)
    expect(picks).toEqual([])
    expect(isOpen()).toBe(true)
  })
})

describe('which picker the shortcut reaches with several panes open', () => {
  it('the pane being typed in, never a hidden or inactive one', () => {
    render(
      <>
        <div>{menu('first')}</div>
        <div>{menu('second')}<input id="typing" /></div>
        <div hidden>{menu('hidden')}<input id="hidden-input" /></div>
        <div>{menu('inactive', { active: false })}<input id="inactive-input" /></div>
      </>
    )
    document.getElementById('typing')!.focus()
    press(cycle)
    expect(picks).toEqual(['second:gamma'])
    for (const id of ['hidden-input', 'inactive-input']) {
      document.getElementById(id)!.focus()
      expect(document.activeElement?.id).toBe(id)
      press(cycle)
      expect(picks.at(-1)).toMatch(/^(first|second):gamma$/)
    }
    expect(picks).toHaveLength(3)
  })
})

describe('keys inside the open menu', () => {
  const search = (): HTMLElement => document.querySelector<HTMLElement>('.mm-pick-list')!

  it('Cmd+/ opens it, a digit picks that favorite and closes it', () => {
    render(menu('a'))
    press(openKey)
    expect(isOpen()).toBe(true)
    press({ key: '2' }, search())
    expect(picks).toEqual(['a:gamma'])
    expect(isOpen()).toBe(false)
  })

  it('a digit past the last favorite picks nothing', () => {
    render(menu('a'))
    press(openKey)
    press({ key: '3' }, search())
    expect(picks).toEqual([])
    expect(isOpen()).toBe(true)
  })

  it('arrows move the highlight and Enter picks it, wrapping at the top', () => {
    render(menu('a', { favorites: [], selectedId: 'alpha' }))
    press(openKey)
    press({ key: 'ArrowDown' }, search())
    press({ key: 'Enter' }, search())
    press(openKey)
    press({ key: 'ArrowUp' }, search())
    press({ key: 'Enter' }, search())
    expect(picks).toEqual(['a:beta', 'a:gamma'])
  })
})
