import type { JSX } from 'react'
import { Star } from 'lucide-react'
import { Button } from '../ui/Button'
import { EFFORT_LABELS, isReasoningEffort } from '../model-sources'
import type { ModelOptionWire, PlanAccountWire } from '../phone-remote-protocol'
import './model-sheet.css'

export type ModelPrefs = {
  current: string
  options: ModelOptionWire[]
  favorites?: string[]
  effort?: Record<string, string>
  accounts?: Record<string, PlanAccountWire[]>
  accountPicks?: Record<string, string>
  think?: boolean
}

export function favoritesFirst<T extends { id: string }>(options: T[], favorites: string[] | undefined): { starred: T[]; rest: T[] } {
  const on = new Set(favorites ?? [])
  return { starred: options.filter((o) => on.has(o.id)), rest: options.filter((o) => !on.has(o.id)) }
}

export function FavoriteStar({ label, on, onToggle, className = '' }: {
  label: string
  on: boolean
  onToggle: (on: boolean) => void
  className?: string
}): JSX.Element {
  return (
    <Button
      variant="bare"
      type="button"
      className={`mm-sheet-star ${className}`}
      data-on={on || undefined}
      aria-pressed={on}
      aria-label={on ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
      onClick={(e) => {
        e.stopPropagation()
        onToggle(!on)
      }}
    >
      <Star size={18} strokeWidth={2} fill={on ? 'currentColor' : 'none'} />
    </Button>
  )
}

function TuneRow({ label, model, value, levels, onChange }: {
  label: string
  model: string
  value: string
  levels: { id: string; label: string }[]
  onChange: (id: string) => void
}): JSX.Element {
  return (
    <div className="mm-sheet-tune">
      <p className="mm-sheet-tune-head">
        {label} <span>· {model}</span>
      </p>
      <div className="mm-sheet-tune-row" role="radiogroup" aria-label={`${label} for ${model}`}>
        {levels.map((l) => (
          <Button
            variant="bare"
            key={l.id}
            type="button"
            role="radio"
            aria-checked={l.id === value}
            className="mm-sheet-chip"
            onClick={() => onChange(l.id)}
          >
            {l.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

export function ModelTune({ models, label, onEffort, onAccount, onThink }: {
  models: ModelPrefs | null | undefined
  label: string
  onEffort?: (id: string, effort: string) => void
  onAccount?: (backend: string, id: string) => void
  onThink?: (on: boolean) => void
}): JSX.Element | null {
  const current = models?.options.find((o) => o.id === models.current)
  if (!current) return null
  const backend = current.id.split(':')[0]
  const backendAccounts = models?.accounts?.[backend] ?? []
  const accountRow = backendAccounts.length >= 2 && onAccount ? (
    <TuneRow
      label="Account"
      model={label}
      value={models?.accountPicks?.[backend] ?? backendAccounts[0].id}
      levels={backendAccounts}
      onChange={(id) => onAccount(backend, id)}
    />
  ) : null
  const efforts = (current.efforts ?? []).filter(isReasoningEffort)
  const effortRow = efforts.length > 0 && onEffort ? (
    <TuneRow
      label="Effort"
      model={label}
      value={models?.effort?.[current.id] && (efforts as string[]).includes(models.effort[current.id]) ? models.effort[current.id] : 'default'}
      levels={(['default', ...efforts] as const).map((id) => ({ id, label: EFFORT_LABELS[id].label }))}
      onChange={(id) => onEffort(current.id, id)}
    />
  ) : null
  const thinkRow = !effortRow && current.thinks && onThink ? (
    <TuneRow
      label="Thinking"
      model={label}
      value={models?.think ? 'think' : 'fast'}
      levels={[{ id: 'fast', label: 'Fast' }, { id: 'think', label: 'Think' }]}
      onChange={(id) => onThink(id === 'think')}
    />
  ) : null
  if (!accountRow && !effortRow && !thinkRow) return null
  return (
    <>
      {accountRow}
      {effortRow}
      {thinkRow}
    </>
  )
}
