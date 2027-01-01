import type { CSSProperties, JSX } from 'react'
import { Maximize2, RefreshCw } from 'lucide-react'
import { PLAN_LOGINS } from '../../../shared/plan-logins'
import type { HideoutPlanProvider, HideoutPlanUsage, HideoutPlanWindow } from '../../../shared/hideout'
import { Button } from './Button'
import { ProviderIcon, type ProviderIconId } from './ProviderIcon'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const WINDOW_MS: Record<HideoutPlanWindow['name'], number> = {
  five_hour: 5 * HOUR_MS,
  week: 7 * DAY_MS
}
const PACE_BAND = 8

type PaceTone = 'behind' | 'on_pace' | 'ahead' | 'maxed'

interface PaceMetrics {
  usedPct: number
  pacePct: number
  delta: number
  tone: PaceTone
  badge: string
  resetIn: string
  resetAt: string
}

const PROVIDER_ICON: Record<HideoutPlanProvider, ProviderIconId> = {
  claude: 'claude',
  codex: 'codex',
  antigravity: 'gemini',
  grok: 'grok'
}

const TONE_COLOR: Record<PaceTone, string> = {
  behind: 'var(--cyan)',
  on_pace: 'var(--green)',
  ahead: 'var(--amber)',
  maxed: 'var(--red)'
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)))
}

function formatResetIn(resetsAt: number, now: number): string {
  const left = resetsAt - now
  if (left <= 0) return 'resetting'
  const mins = Math.round(left / 60_000)
  if (mins < 60) return `${Math.max(1, mins)}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) {
    const remM = mins % 60
    return remM >= 15 ? `${hours}h ${remM}m` : `${hours}h`
  }
  const days = Math.floor(hours / 24)
  const remH = hours % 24
  return remH ? `${days}d ${remH}h` : `${days}d`
}

function formatResetAt(resetsAt: number, now: number): string {
  const d = new Date(resetsAt)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined })
  return resetsAt - now < DAY_MS ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

function computePace(w: HideoutPlanWindow, now: number): PaceMetrics {
  const duration = WINDOW_MS[w.name]
  const remaining = Math.max(0, w.resetsAt - now)
  const elapsed = Math.max(0, Math.min(duration, duration - remaining))
  const usedPct = clampPct(w.usedPct)
  const pacePct = w.resetsAt <= now ? 0 : clampPct((elapsed / duration) * 100)
  const delta = usedPct - pacePct
  let tone: PaceTone = 'on_pace'
  let badge = 'On pace'
  if (usedPct >= PLAN_LOGINS.FULL_PCT && w.resetsAt > now) {
    tone = 'maxed'
    badge = 'Maxed'
  } else if (delta <= -PACE_BAND) {
    tone = 'behind'
    badge = `${Math.abs(delta)}% under`
  } else if (delta >= PACE_BAND) {
    tone = 'ahead'
    badge = `${delta}% ahead`
  }
  return {
    usedPct,
    pacePct,
    delta,
    tone,
    badge,
    resetIn: formatResetIn(w.resetsAt, now),
    resetAt: formatResetAt(w.resetsAt, now)
  }
}

function selectWindows(windows: HideoutPlanWindow[]): HideoutPlanWindow[] {
  if (windows.length <= 2) return windows
  const byName = (name: HideoutPlanWindow['name']): HideoutPlanWindow | undefined =>
    windows.filter((w) => w.name === name).sort((a, b) => b.usedPct - a.usedPct)[0]
  const picked = [byName('five_hour'), byName('week')].filter((w): w is HideoutPlanWindow => Boolean(w))
  return picked.length ? picked : windows.slice(0, 2)
}

function windowLabel(w: HideoutPlanWindow): string {
  const short = w.name === 'five_hour' ? '5h' : 'Week'
  return w.label ? `${w.label} ${short}` : short
}

function barColor(m: PaceMetrics): string {
  if (m.tone === 'maxed') return 'var(--red)'
  if (m.usedPct >= PLAN_LOGINS.WARN_PCT) return 'var(--amber)'
  return m.tone === 'behind' ? 'var(--cyan)' : 'var(--green)'
}

function PlanMeter({ w, now }: { w: HideoutPlanWindow; now: number }): JSX.Element {
  const m = computePace(w, now)
  const gapW = Math.max(0, m.pacePct - m.usedPct)
  const tip = `${windowLabel(w)}: ${m.usedPct}% used, pace is ${m.pacePct}% (${m.badge.toLowerCase()}), resets ${m.resetAt}`
  return (
    <div className={`pmeter ${w.name === 'week' ? 'pwk' : 'p5h'}`} title={tip}>
      <div className="pmhead">
        <span className="pmlbl">{w.name === 'five_hour' ? '5h' : 'Week'}</span>
        <b className="pmpct">{m.usedPct}%</b>
        <span className="pmreset">{m.resetIn}</span>
      </div>
      <div className="ptrack" aria-hidden>
        {gapW > 0 ? <i className="pgap" style={{ left: `${m.usedPct}%`, width: `${gapW}%` }} /> : null}
        <i className="pfill" style={{ width: `${m.usedPct}%`, background: barColor(m) }} />
        {m.pacePct > 0 && m.pacePct < 100 ? <i className="pneedle" style={{ left: `${m.pacePct}%` }} /> : null}
      </div>
    </div>
  )
}

function PlanRow({
  plan,
  showEmail,
  refreshing,
  now
}: {
  plan: HideoutPlanUsage
  showEmail: boolean
  refreshing: boolean
  now: number
}): JSX.Element {
  const shown = selectWindows(plan.windows)
  const slot = (name: HideoutPlanWindow['name']): HideoutPlanWindow | undefined => shown.find((w) => w.name === name)
  const primary = slot('week') ?? shown[0]
  const pace = primary ? computePace(primary, now) : null
  const handle = showEmail ? (plan.email.split('@')[0] ?? '') : ''
  const credits = plan.credits != null ? `${plan.credits.toLocaleString()} credits` : ''
  const sub = [handle, credits].filter(Boolean).join(' · ')
  const fullBreakdown = plan.windows
    .map((w) => {
      const m = computePace(w, now)
      return `${windowLabel(w)}: ${m.usedPct}% used (pace ${m.pacePct}%, resets ${m.resetAt})`
    })
    .join('\n')

  return (
    <div
      className={`prow ${pace ? pace.tone : ''}`}
      style={pace ? ({ '--ptone': TONE_COLOR[pace.tone] } as CSSProperties) : undefined}
      title={fullBreakdown || plan.email || plan.name}
    >
      <span className="tile">
        <ProviderIcon id={PROVIDER_ICON[plan.provider]} size={14} />
      </span>
      <div className="pwho">
        <div className="pname">
          <span>{plan.name}</span>
          {plan.tier ? <em className="ptier">{plan.tier}</em> : null}
        </div>
        {sub ? <div className="psub">{sub}</div> : null}
      </div>
      {shown.length ? (
        (['five_hour', 'week'] as const).map((name) => {
          const w = slot(name)
          return w ? <PlanMeter key={name} w={w} now={now} /> : null
        })
      ) : (
        <div className="pempty">{refreshing ? 'Checking usage...' : 'Not checked yet'}</div>
      )}
      {pace ? (
        <span className={`ppace ${pace.tone}`}>
          <i />
          {pace.badge}
        </span>
      ) : null}
    </div>
  )
}

export function HideoutPlansSection({
  plans,
  refreshing,
  now,
  onRefresh,
  onExpand
}: {
  plans: HideoutPlanUsage[]
  refreshing: boolean
  now: number
  onRefresh: () => void
  onExpand?: () => void
}): JSX.Element | null {
  if (!plans.length) return null
  const counts = new Map<HideoutPlanProvider, number>()
  for (const p of plans) counts.set(p.provider, (counts.get(p.provider) ?? 0) + 1)

  return (
    <section className={`plans ${onExpand ? 'expandable' : ''}`}>
      <div className="ph">
        {onExpand ? (
          <Button variant="bare" className="ph-tap" onClick={onExpand} title="Expand plans">
            <span>Plans</span> <b>{plans.length}</b>
            <span className="exp-ico" aria-hidden>
              <Maximize2 size={12} />
            </span>
          </Button>
        ) : (
          <>
            Plans <b>{plans.length}</b>
          </>
        )}
        <span className="plegend" title="The white tick marks where your usage should be to use the plan up right at reset">
          <i />
          pace
        </span>
        <Button
          variant="bare"
          className={`prefresh ${refreshing ? 'spin' : ''}`}
          disabled={refreshing}
          onClick={(e) => {
            e.stopPropagation()
            onRefresh()
          }}
          aria-label="Refresh plan usage"
          title="Refresh plan usage"
        >
          <RefreshCw size={12} />
        </Button>
      </div>
      {onExpand ? (
        <Button variant="bare" className="panel-tap-body" onClick={onExpand} title="Expand plans">
          {plans.map((p) => (
            <PlanRow key={p.id} plan={p} showEmail={(counts.get(p.provider) ?? 0) > 1} refreshing={refreshing} now={now} />
          ))}
        </Button>
      ) : (
        plans.map((p) => (
          <PlanRow key={p.id} plan={p} showEmail={(counts.get(p.provider) ?? 0) > 1} refreshing={refreshing} now={now} />
        ))
      )}
    </section>
  )
}
