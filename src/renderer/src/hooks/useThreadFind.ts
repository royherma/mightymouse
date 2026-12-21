import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { ThreadFindBarProps } from '../components/ThreadFindBar'

export const THREAD_FIND_EVENT = 'mm-thread-find'
const HIGHLIGHT_ALL = 'mm-find'
const HIGHLIGHT_ACTIVE = 'mm-find-active'
const DOM_MATCH_LIMIT = 500

export function dispatchThreadFind(): boolean {
  const target = document.activeElement?.closest<HTMLElement>('[data-thread-find]')
  if (!target) return false
  target.dispatchEvent(new CustomEvent(THREAD_FIND_EVENT))
  return true
}

function collectDomRanges(root: HTMLElement, query: string): Range[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('[data-thread-find-bar], textarea, input')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    }
  })
  let current = walker.nextNode()
  while (current && ranges.length < DOM_MATCH_LIMIT) {
    const text = current.nodeValue
    if (text) {
      const lower = text.toLowerCase()
      let from = 0
      while (ranges.length < DOM_MATCH_LIMIT) {
        const idx = lower.indexOf(needle, from)
        if (idx === -1) break
        const range = document.createRange()
        range.setStart(current, idx)
        range.setEnd(current, idx + needle.length)
        ranges.push(range)
        from = idx + needle.length
      }
    }
    current = walker.nextNode()
  }
  return ranges
}

function applyHighlights(ranges: Range[], activeIndex: number): void {
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  const HighlightCtor = (
    globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }
  ).Highlight
  if (!registry || !HighlightCtor) return
  if (ranges.length === 0) {
    registry.delete(HIGHLIGHT_ALL)
    registry.delete(HIGHLIGHT_ACTIVE)
    return
  }
  registry.set(HIGHLIGHT_ALL, new HighlightCtor(...ranges))
  const active = ranges[activeIndex]
  if (active) registry.set(HIGHLIGHT_ACTIVE, new HighlightCtor(active))
  else registry.delete(HIGHLIGHT_ACTIVE)
}

function clearHighlights(): void {
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  if (!registry) return
  registry.delete(HIGHLIGHT_ALL)
  registry.delete(HIGHLIGHT_ACTIVE)
}

function scrollRangeIntoView(scrollEl: HTMLElement | null, range: Range | undefined): void {
  if (!range) return
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return
  }
  if (!scrollEl) return
  const box = scrollEl.getBoundingClientRect()
  if (rect.top >= box.top + 24 && rect.bottom <= box.bottom - 24) return
  const delta = rect.top - box.top - box.height / 2 + rect.height / 2
  scrollEl.scrollBy({ top: delta, behavior: 'smooth' })
}

export function useDomThreadFind(
  containerRef: RefObject<HTMLElement | null>,
  scrollRef: RefObject<HTMLElement | null>,
  resetKey: string | undefined
): ThreadFindBarProps {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [focusSignal, setFocusSignal] = useState(0)
  const [total, setTotal] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const [seenKey, setSeenKey] = useState(resetKey)
  const rangesRef = useRef<Range[]>([])

  if (seenKey !== resetKey) {
    setSeenKey(resetKey)
    setOpen(false)
    setQuery('')
    setTotal(0)
    setActiveIndex(0)
  }

  useEffect(() => {
    rangesRef.current = []
    clearHighlights()
  }, [resetKey])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onOpen = (): void => {
      setOpen(true)
      setFocusSignal((n) => n + 1)
    }
    el.addEventListener(THREAD_FIND_EVENT, onOpen)
    return () => el.removeEventListener(THREAD_FIND_EVENT, onOpen)
  }, [containerRef])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (!open || !query.trim()) {
        rangesRef.current = []
        setTotal(0)
        setActiveIndex(0)
        clearHighlights()
        return
      }
      const root = scrollRef.current ?? containerRef.current
      if (!root) return
      const ranges = collectDomRanges(root, query)
      rangesRef.current = ranges
      const startIdx = ranges.length > 0 ? ranges.length - 1 : 0
      setTotal(ranges.length)
      setActiveIndex(startIdx)
      applyHighlights(ranges, startIdx)
      if (ranges[startIdx]) scrollRangeIntoView(scrollRef.current, ranges[startIdx])
    })
    return () => cancelAnimationFrame(frame)
  }, [open, query, containerRef, scrollRef])

  useEffect(() => () => clearHighlights(), [])

  const step = useCallback(
    (delta: number) => {
      const ranges = rangesRef.current
      if (ranges.length === 0) return
      setActiveIndex((prev) => {
        const next = (prev + delta + ranges.length) % ranges.length
        applyHighlights(ranges, next)
        scrollRangeIntoView(scrollRef.current, ranges[next])
        return next
      })
    },
    [scrollRef]
  )

  const close = useCallback(() => {
    setOpen(false)
    setTotal(0)
    setActiveIndex(0)
    rangesRef.current = []
    clearHighlights()
    containerRef.current?.focus()
  }, [containerRef])

  return {
    open,
    query,
    onQueryChange: setQuery,
    total,
    activeIndex,
    onNext: () => step(1),
    onPrev: () => step(-1),
    onClose: close,
    focusSignal
  }
}
