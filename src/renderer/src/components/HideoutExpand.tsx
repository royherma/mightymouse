import type { CSSProperties, JSX } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { PLAN_LOGINS } from '../../../shared/plan-logins'
import { hideoutAgentProvider, type HideoutPlanProvider, type HideoutPlanUsage, type HideoutPlanWindow, type HideoutState, type HideoutVitals } from '../../../shared/hideout'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { Button } from './Button'
import { SpendRows, money } from './HideoutReply'
import { ProviderIcon, type ProviderIconId } from './ProviderIcon'

export type HideoutExpandPanel = 'flow' | 'plans' | 'today' | 'vitals'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const HOURS = 8
const HISTORY = 90
const CHART_W = 920
const CHART_H = 148
const STEP = CHART_W / (HISTORY - 1)
const WINDOW_MS: Record<HideoutPlanWindow['name'], number> = {
  five_hour: 5 * HOUR_MS,
  week: 7 * DAY_MS
}

const PROVIDER_ICON: Record<HideoutPlanProvider, ProviderIconId> = {
  claude: 'claude',
  codex: 'codex',
  antigravity: 'gemini',
  grok: 'grok'
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)))
}

function heat(pct: number): string {
  return pct >= 80 ? 'var(--red)' : pct >= 50 ? 'var(--amber)' : 'var(--cyan)'
}

function rate(bytes: number): string {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB/s`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB/s`
  return `${Math.round(bytes)} B/s`
}

function onFor(s: number): string {
  const d = Math.floor(s / 86_400)
  const h = Math.floor((s % 86_400) / 3600)
  return d ? `on for ${d}d ${h}h` : `on for ${h}h ${Math.floor((s % 3600) / 60)}m`
}

function formatResetAt(resetsAt: number, now: number): string {
  if (resetsAt <= now) return 'resetting'
  const d = new Date(resetsAt)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined })
  return resetsAt - now < DAY_MS ? `resets ${time}` : `resets ${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

function planPace(w: HideoutPlanWindow, now: number): { usedPct: number; pacePct: number; badge: string; color: string } {
  const duration = WINDOW_MS[w.name]
  const remaining = Math.max(0, w.resetsAt - now)
  const elapsed = Math.max(0, Math.min(duration, duration - remaining))
  const usedPct = clampPct(w.usedPct)
  const pacePct = w.resetsAt <= now ? 0 : clampPct((elapsed / duration) * 100)
  const delta = usedPct - pacePct
  if (usedPct >= PLAN_LOGINS.FULL_PCT && w.resetsAt > now) {
    return { usedPct, pacePct, badge: 'Maxed', color: 'var(--red)' }
  }
  if (delta <= -8) {
    return { usedPct, pacePct, badge: `${Math.abs(delta)}% under`, color: 'var(--cyan)' }
  }
  if (delta >= 8) {
    return { usedPct, pacePct, badge: `${delta}% ahead`, color: 'var(--amber)' }
  }
  return { usedPct, pacePct, badge: 'On pace', color: 'var(--green)' }
}

export function HideoutPlansFocus({
  plans,
  sessions,
  refreshing,
  now,
  onRefresh,
  onClose
}: {
  plans: HideoutPlanUsage[]
  sessions: AgentRelaySessionInfo[]
  refreshing: boolean
  now: number
  onRefresh: () => void
  onClose: () => void
}): JSX.Element {
  const activeByProvider = new Map<string, number>()
  for (const s of sessions) {
    const p = hideoutAgentProvider(s)
    activeByProvider.set(p, (activeByProvider.get(p) ?? 0) + 1)
  }

  return (
    <div className="fcard exp-card">
      <div className="fhead exp-head">
        <div>
          <div className="t">Plans &amp; Quotas</div>
          <div className="s">
            {plans.length} connected {plans.length === 1 ? 'plan' : 'plans'} · white tick marks steady pace to reset
          </div>
        </div>
        <div className="flow-actions">
          <Button
            variant="bare"
            className={`exp-btn ${refreshing ? 'spin' : ''}`}
            disabled={refreshing}
            onClick={onRefresh}
            aria-label="Refresh plan usage"
          >
            <RefreshCw size={14} />
            Refresh
          </Button>
          <Button variant="bare" className="fclose" onClick={onClose} aria-label="Close">
            <X size={18} />
          </Button>
        </div>
      </div>

      <div className="exp-plans-grid">
        {plans.map((p) => {
          const liveAgents = activeByProvider.get(p.provider) ?? 0
          return (
            <div key={p.id} className="exp-plan-card">
              <div className="exp-plan-top">
                <span className="tile">
                  <ProviderIcon id={PROVIDER_ICON[p.provider]} size={15} />
                </span>
                <div className="pwho">
                  <div className="pname">
                    <span>{p.name}</span>
                    {p.tier ? <em className="ptier">{p.tier}</em> : null}
                  </div>
                  <div className="psub">
                    {[p.email, p.credits != null ? `${p.credits.toLocaleString()} credits` : ''].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {liveAgents > 0 ? <span className="exp-live-pill">{liveAgents} active</span> : null}
              </div>

              {p.windows.length ? (
                <div className="exp-plan-wins">
                  {p.windows.map((w, idx) => {
                    const m = planPace(w, now)
                    const label = w.label ? `${w.label} · ${w.name === 'five_hour' ? '5h' : 'Week'}` : w.name === 'five_hour' ? '5-hour window' : 'Weekly window'
                    return (
                      <div key={`${w.name}-${idx}`} className="exp-win">
                        <div className="exp-win-head">
                          <span>{label}</span>
                          <span className="exp-win-meta" style={{ color: m.color }}>
                            {m.usedPct}% · {m.badge}
                          </span>
                          <span className="exp-win-reset">{formatResetAt(w.resetsAt, now)}</span>
                        </div>
                        <div className="ptrack exp-track">
                          <i className="pfill" style={{ width: `${m.usedPct}%`, background: m.color }} />
                          {m.pacePct > 0 && m.pacePct < 100 ? <i className="pneedle" style={{ left: `${m.pacePct}%` }} /> : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="pempty">{refreshing ? 'Checking usage...' : 'Not checked yet'}</div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function HideoutTodayFocus({
  answered,
  arrived,
  hideout,
  now,
  onClose
}: {
  answered: number[]
  arrived: number[]
  hideout: HideoutState
  now: number
  onClose: () => void
}): JSX.Element {
  const bucket = (times: number[]): number[] => {
    const out = new Array<number>(HOURS).fill(0)
    for (const t of times) {
      const i = HOURS - 1 - Math.floor((now - t) / HOUR_MS)
      if (i >= 0 && i < HOURS) out[i]++
    }
    return out
  }
  const a = bucket(answered)
  const r = bucket(arrived)
  const max = Math.max(1, ...a, ...r)
  const { usd, answers, free, planUsd = 0 } = hideout.today
  const hourLabels = Array.from({ length: HOURS }, (_, i) => {
    const agoH = HOURS - 1 - i
    if (agoH === 0) return 'now'
    const d = new Date(now - agoH * HOUR_MS)
    return d.toLocaleTimeString([], { hour: 'numeric' })
  })

  return (
    <div className="fcard exp-card">
      <div className="fhead exp-head">
        <div>
          <div className="t">Today&apos;s Activity &amp; Spend</div>
          <div className="s">
            {answers} {answers === 1 ? 'answer' : 'answers'} · {free} free · last {HOURS} hours
          </div>
        </div>
        <Button variant="bare" className="fclose" onClick={onClose} aria-label="Close">
          <X size={18} />
        </Button>
      </div>

      <div className="exp-today-grid">
        <div className="exp-today-chart">
          <div className="exp-bars">
            {a.map((n, i) => (
              <div key={i} className="exp-bar-col">
                <div className="exp-bar-val">{n || r[i] ? `${n}` : ''}</div>
                <div className="exp-bar-pair">
                  <i className="asked" style={{ height: `${Math.max(r[i] ? 6 : 2, (r[i] / max) * 100)}%` }} />
                  <i className="answered" style={{ height: `${Math.max(n ? 6 : 2, (n / max) * 100)}%` }} />
                </div>
                <div className="exp-bar-lbl">{hourLabels[i]}</div>
              </div>
            ))}
          </div>
          <div className="exp-today-legend">
            <span>
              <i className="asked" />
              Asked ({r.reduce((x, y) => x + y, 0)})
            </span>
            <span>
              <i className="answered" />
              Answered ({a.reduce((x, y) => x + y, 0)})
            </span>
          </div>
        </div>

        <div className="exp-today-cost">
          <div className="exp-big-num">{usd ? money(usd) : '$0.00'}</div>
          <div className="exp-big-sub">
            {planUsd ? `${money(planUsd)} more at list price, covered by your plans` : `${free} of ${answers} runs ran locally for free`}
          </div>
          <SpendRows rows={hideout.spend} />
        </div>
      </div>
    </div>
  )
}

export function HideoutVitalsFocus({ v, onClose }: { v: HideoutVitals | null; onClose: () => void }): JSX.Element {
  if (!v) {
    return (
      <div className="fcard exp-card">
        <div className="fhead exp-head">
          <div>
            <div className="t">This Computer</div>
            <div className="s">Reading live vitals...</div>
          </div>
          <Button variant="bare" className="fclose" onClick={onClose} aria-label="Close">
            <X size={18} />
          </Button>
        </div>
      </div>
    )
  }

  const nowCpu = v.cpu[v.cpu.length - 1] ?? 0
  const y = (val: number): number => CHART_H - 10 - (val / 100) * (CHART_H - 22)
  const full = v.cpu.length >= HISTORY
  const x0 = full ? CHART_W - (v.cpu.length - 1) * STEP : 0
  const xEnd = x0 + (v.cpu.length - 1) * STEP
  const pts = v.cpu.map((val, i) => `${(x0 + i * STEP).toFixed(1)},${y(val).toFixed(1)}`).join(' ')
  const color = heat(nowCpu)
  const memPct = v.memTotalGb ? (v.memUsedGb / v.memTotalGb) * 100 : 0
  const busiest = Math.max(1, ...v.top.map((t) => t.pct))

  return (
    <div className="fcard exp-card">
      <div className="fhead exp-head">
        <div>
          <div className="t">This Computer</div>
          <div className="s">
            {v.chip} · {v.cores} cores · {onFor(v.uptimeS)}
          </div>
        </div>
        <Button variant="bare" className="fclose" onClick={onClose} aria-label="Close">
          <X size={18} />
        </Button>
      </div>

      <div className="exp-cpu" style={{ '--beat': color } as CSSProperties}>
        <div className="beat-read">
          <b>{Math.round(nowCpu)}%</b>
          <span>CPU LOAD</span>
        </div>
        <svg className="exp-cpu-svg" viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="hx-exp-cpu-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity=".22" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" x2={CHART_W} y1={y(25)} y2={y(25)} className="grid" />
          <line x1="0" x2={CHART_W} y1={y(50)} y2={y(50)} className="grid" />
          <line x1="0" x2={CHART_W} y1={y(75)} y2={y(75)} className="grid" />
          {v.cpu.length > 1 ? (
            <>
              <polygon points={`${x0},${CHART_H} ${pts} ${xEnd},${CHART_H}`} fill="url(#hx-exp-cpu-fill)" />
              <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            </>
          ) : null}
          <circle cx={Math.max(0, xEnd)} cy={y(nowCpu)} r="4" fill={color} />
        </svg>
      </div>

      <div className="exp-vitals-grid">
        <div className="exp-stat-tile">
          <span className="k">Memory</span>
          <b>
            {v.memUsedGb.toFixed(1)} / {Math.round(v.memTotalGb)} GB
          </b>
          <span className="meter-bar">
            <i style={{ width: `${Math.min(100, memPct)}%`, background: heat(memPct) }} />
          </span>
        </div>
        <div className="exp-stat-tile">
          <span className="k">Network</span>
          <b>↓ {rate(v.netDown)}</b>
          <span className="s">↑ {rate(v.netUp)}</span>
        </div>
        <div className="exp-stat-tile">
          <span className="k">Wi-Fi</span>
          <b>{v.wifi ? `${v.wifi.rateMbps || ''} Mbps`.trim() : 'Wired / Off'}</b>
          <span className="s">{v.wifi ? `${v.wifi.band} · ${v.wifi.rssi} dBm` : 'no wireless link'}</span>
        </div>
        {v.battery.percent !== null ? (
          <div className="exp-stat-tile">
            <span className="k">Battery</span>
            <b>{v.battery.percent}%</b>
            <span className="s">{v.battery.charging ? 'charging' : 'on battery'}</span>
          </div>
        ) : null}
      </div>

      {v.top.length ? (
        <div className="exp-procs">
          <h3>Busiest processes</h3>
          {v.top.map((t) => (
            <div key={t.name} className="app">
              <span className="n">{t.name}</span>
              <span className="fill">
                <i style={{ width: `${(t.pct / busiest) * 100}%`, background: heat(t.pct) }} />
              </span>
              <b>{t.pct < 1 ? '<1' : Math.round(t.pct)}%</b>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
