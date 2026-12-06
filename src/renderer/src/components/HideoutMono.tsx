import type { CSSProperties, JSX } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Button } from './Button'
import { HideoutOrb, ORB_BOX_PX, ORB_R, type HideoutOrbState } from './HideoutOrb'
import { HideoutVoice, ago, control, useChecklist, type Group, type HideoutVoiceProps } from './HideoutView'
import { money } from './HideoutReply'
import { PULSE_AXES } from '../../../shared/session-pulse'
import { HIDEOUT_NAME, type HideoutAsk, type HideoutState } from '../../../shared/hideout'
import './HideoutMono.css'

export type HideoutSkin = 'classic' | 'mono'
export const MONO_SKIN_KEY = 'mm.hideout.skin'
const MONO_VIEW_KEY = 'mm.hideout.monoView'
const MONO_CORE_KEY = 'mm.hideout.monoCore'
type Core = 'dots' | 'rings'

const VIEWS = [
  { id: 'orbit', label: 'Orbit', what: 'Your agents circle the voice orb - click one to look inside' },
  { id: 'grid', label: 'Grid', what: 'Every agent as one row: what it is doing, how it is going, how far along' },
  { id: 'asks', label: 'Asks', what: 'Questions waiting on you, one big at a time - click an answer to send it' },
  { id: 'numbers', label: 'Numbers', what: 'Today in big numbers: working, waiting, stuck, answered and spent' }
] as const
type MonoViewId = (typeof VIEWS)[number]['id']

const HOURS = 12
const HOUR_MS = 3_600_000
const LETTERS = 'ABCDEFGH'
const ORBIT = { cy: 0.47, k: 0.52, r: 318, outer: 432, max: 12 }
const SIDE = { w: 520, orbY: 300, k: 0.4, voiceTop: 500 }
const pad = (n: number): string => String(n).padStart(2, '0')
const DOTS = 3600
const BANDS = 64
const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const DOT_SPIN: Record<HideoutOrbState, number> = { idle: 0.004, listening: 0.006, thinking: 0.03, talking: 0.007, reacting: 0.012, paused: 0.0008 }

interface Props {
  hideout: HideoutState
  groups: Group[]
  asks: HideoutAsk[]
  voice: HideoutVoiceProps
  level: number
  layout: { W: number; H: number; s: number; rail: boolean }
  now: number
  answered: number[]
  arrived: number[]
  focusAsk?: HideoutAsk
  focusGroup?: Group
  phase: string
  still: boolean
  full: boolean
  side: boolean
  onFull: () => void
  onSide: () => void
  onSkin: () => void
}

function useMonoView(): [MonoViewId, (v: MonoViewId) => void] {
  const [view, setView] = useState<MonoViewId>(() => {
    const saved = localStorage.getItem(MONO_VIEW_KEY)
    return VIEWS.some((v) => v.id === saved) ? (saved as MonoViewId) : 'orbit'
  })
  const pick = (v: MonoViewId): void => {
    localStorage.setItem(MONO_VIEW_KEY, v)
    setView(v)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < VIEWS.length) pick(VIEWS[i].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return [view, pick]
}

function DotOrb({ state, level, scale }: { state: HideoutOrbState; level: number; scale: number }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const input = useRef({ state, level, scale })
  input.current = { state, level, scale }
  useEffect(() => {
    const cv = canvas.current
    const g = cv?.getContext('2d')
    if (!cv || !g) return
    const pts = new Float32Array(DOTS * 3)
    const seed = new Float32Array(DOTS)
    for (let i = 0; i < DOTS; i++) {
      const y = 1 - (i / (DOTS - 1)) * 2
      const r = Math.sqrt(1 - y * y)
      pts[i * 3] = Math.cos(GOLDEN * i) * r
      pts[i * 3 + 1] = y
      pts[i * 3 + 2] = Math.sin(GOLDEN * i) * r
      seed[i] = Math.random() * 1000
    }
    const spec = new Float32Array(BANDS)
    const st = { rot: 0, level: 0, boot: 0, think: 0, dim: 1 }
    let clock = 0
    let last = performance.now()
    let raf = 0
    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      clock += dt
      const { state: s, level: lv, scale: k } = input.current
      let target = s === 'paused' ? 0 : 0.04 + Math.sin(clock * 1.3) * 0.02
      if (s === 'thinking') target = 0.18 + Math.sin(clock * 5) * 0.05
      if (s === 'talking') target = 0.12 + lv * 0.8
      if (s === 'listening') target = Math.max(0.1, lv)
      if (s === 'reacting') target = 0.5
      st.level += (target - st.level) * Math.min(1, dt * (target > st.level ? 16 : 6))
      st.think += ((s === 'thinking' ? 1 : 0) - st.think) * Math.min(1, dt * 4)
      st.dim += ((s === 'paused' ? 0.35 : 1) - st.dim) * Math.min(1, dt * 3)
      st.boot = Math.min(1, st.boot + dt / 1.6)
      st.rot += DOT_SPIN[s] + st.level * 0.02
      for (let b = 0; b < BANDS; b++) {
        const v = st.level * (0.3 + 0.7 * Math.abs(Math.sin(b * 0.61 + clock * (2 + st.level * 8)) * Math.cos(b * 0.23 - clock * 1.7)))
        spec[b] += (v - spec[b]) * Math.min(1, dt * (v > spec[b] ? 30 : 6))
      }
      const px = Math.round(Math.min(ORB_BOX_PX * k * Math.min(devicePixelRatio || 1, 2), 1400))
      if (cv.width !== px) {
        cv.width = px
        cv.height = px
      }
      g.clearRect(0, 0, px, px)
      const L = st.level
      const R = px * 0.32 * (1 + L * 0.08) * (0.6 + 0.4 * st.boot)
      const c = px / 2
      const ca = Math.cos(st.rot)
      const sa = Math.sin(st.rot)
      const ct = Math.cos(0.35)
      const sn = Math.sin(0.35)
      const scan = Math.sin(clock * 1.8)
      const base = Math.max(1, px / 420)
      const layers: number[][] = [[], [], []]
      for (let i = 0; i < DOTS; i++) {
        const x0 = pts[i * 3]
        const y0 = pts[i * 3 + 1]
        const z0 = pts[i * 3 + 2]
        const e = spec[Math.min(BANDS - 1, (8 + Math.abs(y0) * 40) | 0)] * (0.55 + 0.45 * Math.sin(Math.atan2(z0, x0) * 3 + clock * 2))
        const band = st.think * Math.max(0, 1 - Math.abs(y0 - scan) * 9)
        const d = 1 + e * 0.6 + band * 0.08 + L * 0.06 * Math.sin(seed[i] + clock * 6) + Math.sin(clock * 1.5 + seed[i]) * 0.01
        const x = (x0 * ca - z0 * sa) * d
        const z = (x0 * sa + z0 * ca) * d
        const y = y0 * d
        const y2 = y * ct - z * sn
        const z2 = y * sn + z * ct
        const persp = 1 / (1.9 - z2 * 0.5)
        layers[(e > 0.4 || band > 0.5) && z2 > -0.2 ? 2 : z2 > 0 ? 1 : 0].push(c + x * R * persp * 1.9, c + y2 * R * persp * 1.9, persp)
      }
      const paint = (arr: number[], a: number, size: number): void => {
        g.fillStyle = `rgba(255,255,255,${(a * st.dim * st.boot).toFixed(3)})`
        for (let i = 0; i < arr.length; i += 3) {
          const r = base * arr[i + 2] * 1.9 * size
          g.fillRect(arr[i] - r / 2, arr[i + 1] - r / 2, r, r)
        }
      }
      paint(layers[0], 0.16, 0.8)
      paint(layers[1], 0.8, 1)
      g.shadowColor = 'rgba(255,255,255,0.9)'
      g.shadowBlur = base * 4
      paint(layers[2], 1, 1.35)
      g.shadowBlur = 0
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={canvas} className="orb" />
}

function Mark({ tone }: { tone: Group['tone'] }): JSX.Element {
  return <i className={`mk ${tone}`} />
}

function Hair({ v }: { v?: number }): JSX.Element {
  return (
    <span className="hair">
      <i style={{ width: `${Math.round((v ?? 0) * 100)}%` }} />
    </span>
  )
}

function Orbit({ groups, cx, cy, hot }: { groups: Group[]; cx: number; cy: number; hot?: string }): JSX.Element {
  const shown = groups.slice(0, ORBIT.max)
  const inner = ORB_R * 1.75 * ORBIT.k
  return (
    <>
      <svg className="rings" style={{ left: cx - ORBIT.outer - 40, top: cy - ORBIT.outer - 40 }} width={(ORBIT.outer + 40) * 2} height={(ORBIT.outer + 40) * 2} aria-hidden>
        <g transform={`translate(${ORBIT.outer + 40} ${ORBIT.outer + 40})`}>
          <circle r={ORBIT.r} className="ring" />
          <circle r={ORBIT.outer} className="ring dash spin" />
          <circle r={ORBIT.r - 54} className="ring faint" />
          {Array.from({ length: 72 }, (_, i) => {
            const a = (i / 72) * Math.PI * 2
            const l = i % 6 === 0 ? 14 : 6
            return <line key={i} className="tick" x1={Math.cos(a) * ORBIT.outer} y1={Math.sin(a) * ORBIT.outer} x2={Math.cos(a) * (ORBIT.outer + l)} y2={Math.sin(a) * (ORBIT.outer + l)} />
          })}
          {shown.map((g, i) => {
            const a = ((-60 + (360 * i) / shown.length) * Math.PI) / 180
            return (
              <line
                key={g.project}
                className={`tether ${g.tone} ${g.project === hot ? 'hot' : ''}`}
                x1={Math.cos(a) * inner}
                y1={Math.sin(a) * inner}
                x2={Math.cos(a) * (ORBIT.r - 8)}
                y2={Math.sin(a) * (ORBIT.r - 8)}
              />
            )
          })}
        </g>
      </svg>
      <div className="sweep" style={{ left: cx - ORBIT.r, top: cy - ORBIT.r, width: ORBIT.r * 2, height: ORBIT.r * 2 }} />
      {shown.map((g, i) => {
        const a = ((-60 + (360 * i) / shown.length) * Math.PI) / 180
        const x = cx + Math.cos(a) * ORBIT.r
        const y = cy + Math.sin(a) * ORBIT.r
        const left = Math.cos(a) < -0.05
        return (
          <Button
            key={g.project}
            variant="bare"
            className={`sat ${g.tone} ${left ? 'left' : ''} ${g.project === hot ? 'hot' : ''}`}
            style={{ left: x, top: y, animationDelay: `${300 + i * 90}ms` } as CSSProperties}
            onClick={() => void control({ kind: 'focus', focus: { kind: 'agent', project: g.project } })}
            title={`Open ${g.project}: its plan and how it is going`}
          >
            <Mark tone={g.tone} />
            <span className="sl">
              <span className="nm">{g.project}</span>
              <span className="do">{g.lead.tldr ?? g.lead.stated ?? g.lead.label}</span>
              <span className="mt">
                {g.word}
                {g.sessions.length > 1 ? ` · ${g.sessions.length} agents` : ''}
                {g.progress !== undefined ? ` · ${Math.round(g.progress * 100)}%` : ''}
              </span>
            </span>
          </Button>
        )
      })}
      {groups.length ? null : (
        <div className="orbit-empty" style={{ left: cx, top: cy + ORBIT.r + 24 }}>
          No agents running. Start one in your terminal and it joins the orbit.
        </div>
      )}
    </>
  )
}

function Grid({ groups, now }: { groups: Group[]; now: number }): JSX.Element {
  return (
    <div className="grid">
      <div className="gh">
        <span>#</span>
        <span>Project</span>
        <span>Doing now</span>
        <span>Status</span>
        <span>Progress</span>
        <span>Model</span>
        <span>Running</span>
      </div>
      {groups.length ? (
        groups.slice(0, 10).map((g, i) => (
          <Button
            key={g.project}
            variant="bare"
            className={`gr ${g.tone}`}
            style={{ animationDelay: `${i * 50}ms` }}
            onClick={() => void control({ kind: 'focus', focus: { kind: 'agent', project: g.project } })}
            title={`Open ${g.project}: its plan and how it is going`}
          >
            <span className="n">{pad(i + 1)}</span>
            <span className="nm">{g.project}</span>
            <span className="do">{g.lead.tldr ?? g.lead.stated ?? g.lead.label}</span>
            <span className="st">
              <Mark tone={g.tone} />
              {g.word}
            </span>
            <span className="pg">
              <Hair v={g.progress} />
              <b>{g.progress === undefined ? '--' : `${Math.round(g.progress * 100)}%`}</b>
            </span>
            <span className="md">{g.sessions.length > 1 ? `${g.sessions.length} agents` : (g.lead.model ?? '--')}</span>
            <span className="tm">{g.lead.since ? ago(g.lead.since, now) : '--'}</span>
          </Button>
        ))
      ) : (
        <div className="void">No agents running.</div>
      )}
    </div>
  )
}

function Asks({ asks, lead, now }: { asks: HideoutAsk[]; lead?: HideoutAsk; now: number }): JSX.Element {
  const first = lead ?? asks[0]
  if (!first)
    return (
      <div className="asks">
        <div className="calm">Nothing needs you.</div>
        <div className="calm-sub">Your agents keep working. New questions land here the moment they ask.</div>
      </div>
    )
  const rest = asks.filter((a) => a.id !== first.id)
  return (
    <div className="asks">
      <div className="ahead">
        <span>{first.project ?? 'An agent'}</span>
        <span>asked {ago(first.createdAt, now)} ago</span>
        <span>
          {pad(asks.indexOf(first) + 1)} / {pad(asks.length)}
        </span>
      </div>
      <div className="aq">{first.question}</div>
      <div className="opts">
        {first.options.map((o, k) => {
          const pct = first.pcts[k]
          return (
            <Button
              key={o}
              variant="bare"
              className={`ao ${k === first.recommended ? 'top' : ''}`}
              onClick={() => void control({ kind: 'answer', askId: first.id, option: k })}
              title={`Send "${o}" as your answer`}
            >
              <span className="k">{LETTERS[k]}</span>
              <span className="l">
                {o}
                {k === first.recommended && !first.approve ? <small>Recommended</small> : null}
              </span>
              <span className="p">{pct === undefined ? '' : `${Math.round(pct)}%`}</span>
              {pct === undefined ? null : <Hair v={pct / 100} />}
            </Button>
          )
        })}
      </div>
      <div className="asay">
        Say <q>A</q>, <q>the second one</q> or <q>back</q>
      </div>
      {rest.length ? (
        <div className="next">
          <div className="lbl">Also waiting</div>
          {rest.slice(0, 3).map((a) => (
            <Button key={a.id} variant="bare" className="nx" onClick={() => void control({ kind: 'focus', focus: { kind: 'ask', id: a.id } })} title="Show this question">
              <span className="nm">{a.project ?? 'Agent'}</span>
              <span className="q">{a.question}</span>
              <span className="tm">{ago(a.createdAt, now)}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function Numbers({ hideout, groups, asks, answered, arrived, now }: { hideout: HideoutState; groups: Group[]; asks: HideoutAsk[]; answered: number[]; arrived: number[]; now: number }): JSX.Element {
  const dayStart = new Date(now).setHours(0, 0, 0, 0)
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
  const cells = [
    { k: 'Working', v: groups.filter((g) => g.tone !== 'done').length, sub: `${groups.reduce((n, g) => n + g.sessions.length, 0)} agents in total` },
    { k: 'Need you', v: asks.length, sub: asks.length ? 'press 3 to answer' : 'nothing waiting', hot: asks.length > 0 },
    { k: 'Stuck', v: groups.filter((g) => g.tone === 'stuck').length, sub: 'going in circles or drifting' },
    { k: 'Answered today', v: answered.filter((t) => t >= dayStart).length, sub: `${HOURS}h below` }
  ]
  return (
    <div className="nums">
      <div className="cells">
        {cells.map((c, i) => (
          <div key={c.k} className={`cell ${c.hot ? 'hot' : ''}`} style={{ animationDelay: `${i * 80}ms` }}>
            <span className="k">{c.k}</span>
            <b>{pad(c.v)}</b>
            <span className="sub">{c.sub}</span>
          </div>
        ))}
      </div>
      <div className="hist">
        <div className="bars">
          {a.map((n, i) => (
            <span key={i} className="col" title={`${r[i]} asked, ${n} answered`}>
              <i className="asked" style={{ height: `${(r[i] / max) * 100}%` }} />
              <i className="answered" style={{ height: `${(n / max) * 100}%` }} />
            </span>
          ))}
        </div>
        <div className="axis">
          <span>{HOURS}h ago</span>
          <span>
            <i className="asked" /> asked <i className="answered" /> answered
          </span>
          <span>now</span>
        </div>
      </div>
      <div className="spent">
        <span className="k">Spent today</span>
        <b>{usd ? money(usd) : '$0.00'}</b>
        <span>
          across {answers} {answers === 1 ? 'answer' : 'answers'}, {free} free{planUsd ? `, ${money(planUsd)} more covered by your plans` : ''}
        </span>
      </div>
    </div>
  )
}

function Focus({ group, hideout, now }: { group: Group; hideout: HideoutState; now: number }): JSX.Element {
  const lead = group.lead
  const items = useChecklist(lead)?.items ?? []
  const scores = lead.sessionId ? hideout.scores[lead.sessionId] : undefined
  const axes = scores ? PULSE_AXES.map((a) => ({ label: a.label, v: scores[a.key] ?? 0 })) : group.progress !== undefined ? [{ label: 'Progress', v: Math.round(group.progress * 100) }] : []
  return (
    <div className="mfocus">
      <div className="fh">
        <Mark tone={group.tone} />
        <span className="nm">{group.project}</span>
        <span className="vd">{group.word}</span>
      </div>
      <div className="fs">{[lead.model, lead.since ? `running ${ago(lead.since, now)}` : '', group.sessions.length > 1 ? `${group.sessions.length} agents` : ''].filter(Boolean).join(' · ')}</div>
      <div className="lbl">{items.length ? 'Its plan' : 'Its agents'}</div>
      <div className="plan">
        {items.length
          ? items.slice(0, 9).map((it, k) => (
              <div key={k} className={`ps ${it.status === 'completed' ? 'did' : it.status === 'in_progress' ? 'now' : ''}`}>
                <span className="n">{pad(k + 1)}</span>
                <span>{it.label}</span>
              </div>
            ))
          : group.sessions.slice(0, 6).map((s, k) => (
              <div key={k} className="ps now">
                <span className="n">{pad(k + 1)}</span>
                <span>{s.tldr ?? s.stated ?? s.label}</span>
              </div>
            ))}
      </div>
      {axes.length ? (
        <>
          <div className="lbl">How it&apos;s going</div>
          {axes.map((a) => (
            <div key={a.label} className={`fx ${a.v < 50 ? 'low' : ''}`}>
              <span>{a.label}</span>
              <Hair v={a.v / 100} />
              <b>{a.v}</b>
            </div>
          ))}
        </>
      ) : null}
      {lead.preview || lead.tldr ? (
        <>
          <div className="lbl">Last thing it said</div>
          <div className="said">{lead.preview ?? lead.tldr}</div>
        </>
      ) : null}
      <Button variant="bare" className="fback" onClick={() => void control({ kind: 'back' })} title="Close this agent (Esc)">
        Close <kbd>esc</kbd>
      </Button>
    </div>
  )
}

export function HideoutMono(p: Props): JSX.Element {
  const [picked, pick] = useMonoView()
  const [core, setCore] = useState<Core>(() => (localStorage.getItem(MONO_CORE_KEY) === 'rings' ? 'rings' : 'dots'))
  const flipCore = (): void =>
    setCore((v) => {
      const next = v === 'dots' ? 'rings' : 'dots'
      localStorage.setItem(MONO_CORE_KEY, next)
      return next
    })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'c' || e.key === 'C') flipCore()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const { W, H, s, rail } = p.layout
  const view: MonoViewId = p.focusAsk ? 'asks' : rail && picked === 'orbit' ? 'grid' : picked
  const orbit = view === 'orbit'
  const home = rail
    ? { x: W / 2, y: 150, k: 0.4 }
    : orbit
      ? { x: W / 2, y: Math.round(H * ORBIT.cy), k: ORBIT.k }
      : { x: W - 64 - SIDE.w / 2, y: SIDE.orbY, k: SIDE.k }
  const working = p.groups.filter((g) => g.tone !== 'done').length
  const stuck = p.groups.filter((g) => g.tone === 'stuck').length
  const dayStart = new Date(p.now).setHours(0, 0, 0, 0)
  const d = new Date(p.now)
  return (
    <div className={`hideout mono ${p.phase} v-${view} ${p.focusGroup ? 'focus' : ''} ${p.still && !rail ? 'still' : ''} ${rail ? 'rail' : ''}`}>
      <div className="stage" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${s})` }}>
        <i className="corner tl" />
        <i className="corner tr" />
        <i className="corner bl" />
        <i className="corner br" />
        {orbit ? <i className="axis-h" style={{ top: home.y }} /> : null}
        {orbit ? <i className="axis-v" style={{ left: home.x }} /> : null}

        <div className="orb-wrap" style={{ width: ORB_BOX_PX, height: ORB_BOX_PX, transform: `translate(${home.x - ORB_BOX_PX / 2}px, ${home.y - ORB_BOX_PX / 2}px) scale(${home.k})` }}>
          {core === 'dots' ? <DotOrb state={p.voice.mode} level={p.level} scale={s * home.k} /> : <HideoutOrb state={p.voice.mode} level={p.level} scale={s * home.k} mono />}
        </div>

        <header className="mbar">
          <div className="mark">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden>
              <circle cx="12" cy="12" r="10" opacity=".4" />
              <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
            </svg>
            MightyMouse <span>/ {HIDEOUT_NAME}</span>
          </div>
          <div className="count">
            <span title="Projects with an agent still working">
              <b>{pad(working)}</b> working
            </span>
            <span className={p.asks.length ? 'hot' : ''} title="Questions waiting on your answer">
              <b>{pad(p.asks.length)}</b> need you
            </span>
            <span className={stuck ? 'hot' : ''} title="Agents going in circles or drifting off their goal">
              <b>{pad(stuck)}</b> stuck
            </span>
            <span title="Questions you answered since midnight">
              <b>{pad(p.answered.filter((t) => t >= dayStart).length)}</b> answered
            </span>
          </div>
          <div className="time">
            <b>{d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</b>
            <span>{d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          </div>
        </header>

        {orbit ? <Orbit groups={p.groups} cx={home.x} cy={home.y} hot={p.focusGroup?.project} /> : null}
        {!orbit ? (
          <main className="content" style={rail ? { top: 470 } : { right: SIDE.w + 128 }}>
            {view === 'grid' ? <Grid groups={p.groups} now={p.now} /> : null}
            {view === 'asks' ? <Asks asks={p.asks} lead={p.focusAsk} now={p.now} /> : null}
            {view === 'numbers' ? <Numbers hideout={p.hideout} groups={p.groups} asks={p.asks} answered={p.answered} arrived={p.arrived} now={p.now} /> : null}
          </main>
        ) : null}

        <div
          className="voice"
          style={
            rail
              ? { top: 236 }
              : orbit
                ? { top: H - 236 }
                : { top: SIDE.voiceTop, left: W - 64 - SIDE.w / 2, width: SIDE.w }
          }
        >
          <HideoutVoice {...p.voice} />
        </div>

        {p.focusGroup ? <Focus group={p.focusGroup} hideout={p.hideout} now={p.now} /> : null}
      </div>

      <div className="grab">
        <i />
      </div>
      <nav className="mnav" aria-label={`${HIDEOUT_NAME} views`}>
        <div className="views">
          {VIEWS.map((v, i) => (
            <Button key={v.id} variant="bare" className={view === v.id ? 'on' : ''} onClick={() => pick(v.id)} title={`${v.what} (${i + 1})`}>
              <span className="n">{pad(i + 1)}</span>
              {v.label}
            </Button>
          ))}
        </div>
        <div className="acts">
          <Button variant="bare" onClick={flipCore} title="Change the centre piece: a sphere of dots that moves with the voice, or the ring dial (C)">
            Core: {core === 'dots' ? 'Dots' : 'Rings'} <kbd>C</kbd>
          </Button>
          <Button variant="bare" onClick={p.onSkin} title="Switch back to the colour look (V)">
            Look: Mono <kbd>V</kbd>
          </Button>
          <Button variant="bare" onClick={p.onSide} title={p.side ? 'Leave side view (S)' : 'Dock the Hideout to the side of the screen (S)'}>
            {p.side ? 'Leave side' : 'Side'} <kbd>S</kbd>
          </Button>
          <Button variant="bare" onClick={p.onFull} title={p.full ? 'Exit full screen (F)' : 'Fill the screen (F)'}>
            {p.full ? 'Windowed' : 'Full screen'} <kbd>F</kbd>
          </Button>
          <Button variant="bare" className={p.hideout.paused ? 'on' : ''} onClick={() => void control({ kind: p.hideout.paused ? 'resume' : 'pause' })} title="Stop listening and talking until you resume (space)">
            {p.hideout.paused ? 'Resume' : 'Pause'} <kbd>space</kbd>
          </Button>
          <Button variant="bare" onClick={() => void control({ kind: 'close' })} title="Close the Hideout (Esc)">
            Exit <kbd>esc</kbd>
          </Button>
        </div>
      </nav>
    </div>
  )
}
