import { useEffect, useRef, type JSX } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { Button } from './Button'
import './ThreadFindBar.css'

export interface ThreadFindBarProps {
  open: boolean
  query: string
  onQueryChange: (next: string) => void
  total: number
  activeIndex: number
  onNext: () => void
  onPrev: () => void
  onClose: () => void
  focusSignal: number
}

export function ThreadFindBar({
  open,
  query,
  onQueryChange,
  total,
  activeIndex,
  onNext,
  onPrev,
  onClose,
  focusSignal
}: ThreadFindBarProps): JSX.Element | null {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [open, focusSignal])

  if (!open) return null
  const hasQuery = query.trim().length > 0
  const countText = hasQuery ? (total > 0 ? `${activeIndex + 1} / ${total}` : '0 / 0') : null

  return (
    <div
      className="thread-find-bar"
      data-thread-find-bar=""
      role="search"
      aria-label="Find in thread"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        } else if (e.key === 'Enter') {
          e.preventDefault()
          e.stopPropagation()
          if (e.shiftKey) onPrev()
          else onNext()
        } else if (e.metaKey && !e.ctrlKey && !e.altKey) {
          const k = e.key.toLowerCase()
          if (k === 'f') {
            e.preventDefault()
            e.stopPropagation()
            inputRef.current?.focus()
            inputRef.current?.select()
          } else if (k === 'g') {
            e.preventDefault()
            e.stopPropagation()
            if (e.shiftKey) onPrev()
            else onNext()
          }
        }
      }}
    >
      <Search size={13} className="text-muted shrink-0" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Find in thread…"
        aria-label="Find in thread"
        className="thread-find-input"
      />
      {countText !== null && (
        <span className="thread-find-count" data-empty={total === 0 ? '' : undefined}>
          {countText}
        </span>
      )}
      <Button
        variant="bare"
        className="thread-find-btn"
        disabled={total === 0}
        onClick={onPrev}
        title="Previous match (⇧↩)"
        aria-label="Previous match"
      >
        <ChevronUp size={14} />
      </Button>
      <Button
        variant="bare"
        className="thread-find-btn"
        disabled={total === 0}
        onClick={onNext}
        title="Next match (↩)"
        aria-label="Next match"
      >
        <ChevronDown size={14} />
      </Button>
      <Button
        variant="bare"
        className="thread-find-btn"
        onClick={onClose}
        title="Close (Esc)"
        aria-label="Close find"
      >
        <X size={13} />
      </Button>
    </div>
  )
}
