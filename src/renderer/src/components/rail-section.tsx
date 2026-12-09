import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { Button } from './Button'

const ISLANDS_MIN_WIDTH = 480
const IslandsGrid = createContext(false)

export function RailIslands(props: { children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= ISLANDS_MIN_WIDTH))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <IslandsGrid.Provider value={wide}>
      <div ref={ref} className="agent-rail-islands" data-grid={wide || undefined}>
        {props.children}
      </div>
    </IslandsGrid.Provider>
  )
}

export function RailSection(props: {
  title: string
  open: boolean
  onToggle: () => void
  badge?: React.ReactNode
  pinned?: boolean
  icon?: LucideIcon
  children: React.ReactNode
}): React.JSX.Element {
  const Icon = props.icon
  const inGrid = useContext(IslandsGrid)
  const open = props.open || inGrid
  const pinned = props.pinned || inGrid
  return (
    <div className="agent-rail-section">
      <Button
        variant="bare"
        className="agent-rail-section-toggle"
        aria-expanded={open}
        onClick={pinned ? undefined : props.onToggle}
        data-pinned={pinned || undefined}
      >
        {!pinned && <ChevronRight size={12} strokeWidth={2.5} data-open={open || undefined} />}
        {Icon && <Icon className="agent-rail-section-icon" size={13} strokeWidth={2.25} />}
        {props.title}
        {props.badge && <span className="agent-rail-section-badge">{props.badge}</span>}
      </Button>
      {open && <div className="agent-rail-section-body">{props.children}</div>}
    </div>
  )
}
