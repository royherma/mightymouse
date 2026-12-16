import type { CSSProperties, JSX } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, MicOff, PanelRight, PanelRightClose } from 'lucide-react'
import { CONFIG } from '../../../shared/config'
import { Button } from './Button'
import { HideoutPlansFocus, HideoutTodayFocus, HideoutVitalsFocus, type HideoutExpandPanel } from './HideoutExpand'
import { HideoutFlowCard, HideoutFlowFocus } from './HideoutFlow'
import { HideoutVitalsCard } from './HideoutVitals'
import { HideoutPlansSection } from './HideoutPlans'
import { HideoutChain, HideoutReply, SpendRows, money, type PlaybackClock } from './HideoutReply'
import { HideoutOrb, ORB_BOX_PX, ORB_R, ORB_STATES, type HideoutOrbState } from './HideoutOrb'
import { HideoutMono, MONO_SKIN_KEY, type HideoutSkin } from './HideoutMono'
import { ProjectIcon } from '../../../shared/project-icons'
import { useAgentRelay } from '../hooks/useAgentRelay'
import { PULSE_AXES } from '../../../shared/session-pulse'
import { HIDEOUT_FULL, HIDEOUT_NAME, HIDEOUT_SIDE, HIDEOUT_STUCK_VERDICTS, HIDEOUT_WINDOW, hideoutAsks, isHideoutFull, isHideoutSide, projectOf, type HideoutAsk, type HideoutControl, type HideoutState } from '../../../shared/hideout'
import type { CompanionState } from '../../../shared/companion-state'
import type { AgentChecklist, AgentRelaySessionInfo } from '../../../shared/types'
import './HideoutView.css'
import { sessionRef } from '../../../shared/relay-status'

const HOURS = 8
const HOUR_MS = 3_600_000
const STILL_MS = 2500
const BOOT_MS = 1300
const REPLY_SETTLE_MS = 9000
const REPLY_FADE_MS = 15_000
const HINT_ROTATE_MS = 18_000
const RAIL_BELOW_PX = 900
const RAIL = { W: 420, orbY: 150, orbK: 0.4, voiceTop: 236, colsTop: 450 }
const LETTERS = 'ABCDEFGH'
const PALETTE = [
  CONFIG.THEME_TOKENS.hideoutOrange,
  CONFIG.THEME_TOKENS.hideoutAmber,
  CONFIG.THEME_TOKENS.hideoutCyan,
  CONFIG.THEME_TOKENS.hideoutGreen,
  CONFIG.THEME_TOKENS.hideoutViolet
]
const RANK = { stuck: 3, needs_you: 2, on_track: 1, done: 0 }
type Tone = keyof typeof RANK
export type HideoutMic = 'on' | 'off' | 'busy' | 'blocked'

const MIC_WORD: Record<HideoutMic | 'muted', string> = {
  on: 'Mic on',
  off: 'Mic off',
  muted: 'Mic muted',
  busy: 'Mic busy with dictation',
  blocked: 'Mic blocked - allow it in System Settings'
}

const STATUS_WORD: Record<HideoutOrbState, string> = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking',
  talking: 'Speaking',
  reacting: 'Done',
  paused: 'Paused'
}

const VERDICT_WORD: Record<string, string> = {
  on_track: 'On track',
  done: 'Done',
  needs_you: 'Needs you',
  looping: 'Going in circles',
  off_goal: 'Drifting',
  thin_proof: 'Light on proof',
  risky: 'Risky'
}

const ICON_CHECK = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4 10.5l4 4 8-9" />
  </svg>
)
const ICON_RING = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <circle cx="10" cy="10" r="7" opacity=".3" />
    <path d="M10 3a7 7 0 0 1 7 7" />
  </svg>
)
const ICON_MIC = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
    <rect x="7" y="2.5" width="6" height="10" rx="3" />
    <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" />
  </svg>
)
const ICON_EXPAND = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3h5v5M8 17H3v-5M17 3l-5.5 5.5M3 17l5.5-5.5" />
  </svg>
)
const ICON_SHRINK = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M16 9h-5V4M4 11h5v5M11 9l6-6M9 11l-6 6" />
  </svg>
)
const ICON_DOT = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <circle cx="10" cy="10" r="5" opacity=".45" />
  </svg>
)

export interface Group {
  project: string
  sessions: AgentRelaySessionInfo[]
  lead: AgentRelaySessionInfo
  tone: Tone
  word: string
  progress?: number
}

export function useHideout(): HideoutState | null {
  const [hideout, setHideout] = useState<HideoutState | null>(null)
  useEffect(() => {
    void window.api.hideoutControl({ kind: 'get' }).then(setHideout)
    return window.api.onHideoutState(setHideout)
  }, [])
  return hideout
}

export const control = (c: HideoutControl): Promise<HideoutState> => window.api.hideoutControl(c)

export function ago(at: number, now: number): string {
  const m = Math.max(0, Math.round((now - at) / 60_000))
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`
}

function colorOf(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

function Avatar({ name, session }: { name: string; session?: AgentRelaySessionInfo }): JSX.Element {
  const p = session?.project
  return (
    <span className="av" style={{ '--c': colorOf(name) } as CSSProperties}>
      {p?.imageBase64 ? (
        <img src={`data:image/png;base64,${p.imageBase64}`} alt="" />
      ) : p?.icon ? (
        <ProjectIcon id={p.icon} size={18} />
      ) : (
        name[0]?.toUpperCase()
      )}
    </span>
  )
}

function toneOf(s: AgentRelaySessionInfo, verdicts: Record<string, string>): { tone: Tone; word: string } {
  if ((s.waiting ?? 0) > 0) return { tone: 'needs_you', word: 'Needs you' }
  const v = s.sessionId ? verdicts[s.sessionId] : undefined
  if (!v) return { tone: 'on_track', word: 'Working' }
  if (HIDEOUT_STUCK_VERDICTS.includes(v) || v === 'risky') return { tone: 'stuck', word: VERDICT_WORD[v] }
  if (v === 'needs_you' || v === 'thin_proof') return { tone: 'needs_you', word: VERDICT_WORD[v] }
  return { tone: v === 'done' ? 'done' : 'on_track', word: VERDICT_WORD[v] ?? 'Working' }
}

function groupByProject(sessions: AgentRelaySessionInfo[], verdicts: Record<string, string>): Group[] {
  const by = new Map<string, AgentRelaySessionInfo[]>()
  for (const s of sessions) by.set(projectOf(s), [...(by.get(projectOf(s)) ?? []), s])
  const groups = [...by].map(([project, list]) => {
    const ranked = list
      .map((s) => ({ s, ...toneOf(s, verdicts) }))
      .sort((a, b) => RANK[b.tone] - RANK[a.tone] || (b.s.lastActivityAt ?? 0) - (a.s.lastActivityAt ?? 0))
    const withProgress = list.filter((s) => s.progress !== undefined)
    return {
      project,
      sessions: list,
      lead: ranked[0].s,
      tone: ranked[0].tone,
      word: ranked[0].word,
      progress: withProgress.length ? withProgress.reduce((n, s) => n + (s.progress ?? 0), 0) / withProgress.length : undefined
    }
  })
  return groups.sort((a, b) => RANK[b.tone] - RANK[a.tone] || (b.lead.lastActivityAt ?? 0) - (a.lead.lastActivityAt ?? 0))
}

function OptRows({ ask }: { ask: HideoutAsk }): JSX.Element {
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => setPicked(null), [ask.id])
  return (
    <>
      {ask.options.map((o, k) => {
        const pct = ask.pcts[k]
        const isPicked = picked === k
        const isOther = picked !== null && picked !== k
        return (
          <Button
            key={o}
            variant="bare"
            disabled={picked !== null}
            className={`opt ${k === ask.recommended ? 'top' : ''} ${isPicked ? 'picked' : ''} ${isOther ? 'other' : ''}`}
            onClick={() => {
              setPicked(k)
              void control({ kind: 'answer', askId: ask.id, option: k })
            }}
          >
            <span className="k">{isPicked ? ICON_CHECK : LETTERS[k]}</span>
            <span className="l">
              {o}
              {isPicked ? <small>Sent</small> : k === ask.recommended && !ask.approve ? <small>Recommended</small> : null}
            </span>
            <span className="p">{pct === undefined ? '' : `${Math.round(pct)}%`}</span>
            {pct === undefined ? null : (
              <span className="fill">
                <i style={{ width: `${Math.max(2, pct)}%` }} />
              </span>
            )}
          </Button>
        )
      })}
    </>
  )
}

function TodayChart({ answered, arrived, hideout, now }: { answered: number[]; arrived: number[]; hideout: HideoutState; now: number }): JSX.Element {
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
  return (
    <div className="today">
      <div className="bars">
        {a.map((n, i) => (
          <span key={i} className="col" title={`${r[i]} asked, ${n} answered`}>
            <i className="asked" style={{ height: `${(r[i] / max) * 100}%` }} />
            <i className="answered" style={{ height: `${(n / max) * 100}%` }} />
          </span>
        ))}
      </div>
      <div className="legend">
        <span>{HOURS}h ago</span>
        <span>
          <i className="asked" />
          asked
          <i className="answered" />
          answered
        </span>
        <span>now</span>
      </div>
      <div className="cost">
        <b>{usd ? money(usd) : '$0.00'}</b>
        <span>
          across {answers} {answers === 1 ? 'answer' : 'answers'}, {free} free
        </span>
      </div>
      {planUsd ? <div className="covered">{money(planUsd)} more at list price, covered by your plans</div> : null}
      <SpendRows rows={hideout.spend} />
    </div>
  )
}

export function useChecklist(session: AgentRelaySessionInfo | undefined): AgentChecklist | undefined {
  const ref = session ? sessionRef(session) : undefined
  const [value, setValue] = useState<{ ref?: string; list?: AgentChecklist }>({})
  useEffect(() => {
    if (!ref) return
    let live = true
    const load = (): void => {
      void window.api.agentRelaySessionChecklist(ref).then(
        (list) => live && setValue({ ref, list }),
        () => undefined
      )
    }
    load()
    const poll = setInterval(load, 5000)
    return () => {
      live = false
      clearInterval(poll)
    }
  }, [ref])
  return value.ref === ref ? value.list : undefined
}

function AgentFocus({ group, hideout, now }: { group: Group; hideout: HideoutState; now: number }): JSX.Element {
  const lead = group.lead
  const checklist = useChecklist(lead)
  const scores = lead.sessionId ? hideout.scores[lead.sessionId] : undefined
  const axes = scores
    ? PULSE_AXES.map((a) => ({ label: a.label, v: scores[a.key] ?? 0, color: a.key === 'proof' ? 'var(--violet)' : (scores[a.key] ?? 0) < 50 ? 'var(--red)' : 'var(--cyan)' }))
    : group.progress !== undefined
      ? [{ label: 'Progress', v: Math.round(group.progress * 100), color: 'var(--cyan)' }]
      : []
  const items = checklist?.items ?? []
  return (
    <div className="fcard">
      <div className="fhead">
        <Avatar name={group.project} session={lead} />
        <div>
          <div className="t">{group.project}</div>
          <div className="s">
            {[lead.model, lead.since ? `running ${ago(lead.since, now)}` : '', group.sessions.length > 1 ? `${group.sessions.length} agents` : ''].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className={`verdict ${group.tone}`}>
          <i />
          {group.word}
        </div>
      </div>
      <div className="fgrid">
        <div>
          <h3>{items.length ? 'Its plan' : 'Its agents'}</h3>
          {items.length
            ? items.slice(0, 9).map((it, k) => (
                <div key={k} className={`step ${it.status === 'completed' ? 'did' : it.status === 'in_progress' ? 'now' : ''}`}>
                  {it.status === 'completed' ? ICON_CHECK : it.status === 'in_progress' ? ICON_RING : ICON_DOT}
                  <span>{it.label}</span>
                </div>
              ))
            : group.sessions.slice(0, 6).map((s, k) => (
                <div key={k} className="step now">
                  {ICON_RING}
                  <span>{s.tldr ?? s.stated ?? s.label}</span>
                </div>
              ))}
        </div>
        <div>
          <h3>How it&apos;s going</h3>
          {axes.map((a) => (
            <div key={a.label} className="axis">
              <span>{a.label}</span>
              <span className="fill">
                <i style={{ width: `${a.v}%`, background: a.color }} />
              </span>
              <b>{a.v}</b>
            </div>
          ))}
          {lead.preview || lead.tldr ? (
            <div className="said">
              <span>Last thing it said</span>
              {lead.preview ?? lead.tldr}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function AskFocus({ ask, session, now }: { ask: HideoutAsk; session?: AgentRelaySessionInfo; now: number }): JSX.Element {
  const name = ask.project ?? 'An agent'
  return (
    <div className="fcard decision">
      <div className="fhead">
        <Avatar name={name} session={session} />
        <div>
          <div className="t">{name}</div>
          <div className="s">asked {ago(ask.createdAt, now)} ago</div>
        </div>
        <div className="verdict needs_you">
          <i />
          Needs you
        </div>
      </div>
      <div className="fq">{ask.question}</div>
      <OptRows ask={ask} />
      <div className="fsay">
        Say <q>A</q>, <q>the second one</q>, or <q>back</q>.
      </div>
    </div>
  )
}

export interface HideoutVoiceProps {
  hideout: HideoutState
  state: CompanionState
  mode: HideoutOrbState
  mic: HideoutMic
  micState: HideoutMic | 'muted'
  wakeOn: boolean
  onMicToggle: () => void
  micLevel: number
  speaking: boolean
  position: PlaybackClock
  hint: string
}

export function HideoutVoice({ hideout, state, mode, mic, micState, wakeOn, onMicToggle, micLevel, speaking, position, hint }: HideoutVoiceProps): JSX.Element {
  const hearing = micState === 'on'
  const statusColor = `rgb(${ORB_STATES[mode].rgb.join(',')})`
  const [fade, setFade] = useState<'fresh' | 'settling' | 'faded'>('fresh')
  const [hovering, setHovering] = useState(false)
  const turnKey = `${hideout.heard}|${hideout.reply}|${hideout.chain.length}`
  const activeTurn = speaking || state === 'listening' || state === 'thinking'

  useEffect(() => {
    setFade('fresh')
  }, [turnKey, activeTurn])

  useEffect(() => {
    if (activeTurn || hideout.paused || hovering || (!hideout.reply && !hideout.heard)) return
    const t1 = setTimeout(() => setFade('settling'), REPLY_SETTLE_MS)
    const t2 = setTimeout(() => setFade('faded'), REPLY_FADE_MS)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [activeTurn, hideout.paused, hovering, hideout.reply, hideout.heard, turnKey])

  const showResponse = !hideout.paused && fade !== 'faded'
  const phaseClass = hovering ? 'fresh' : fade

  return (
    <div
      className={`voice-inner ${phaseClass}`}
      onMouseEnter={() => {
        setHovering(true)
        if (fade === 'settling') setFade('fresh')
      }}
      onMouseLeave={() => setHovering(false)}
    >
      <div className="status">
        <Button
          variant="bare"
          className={`mic ${hearing ? 'on' : 'off'} ${mic === 'off' ? 'muted' : ''}`}
          onClick={onMicToggle}
          disabled={mic === 'busy' || mic === 'blocked'}
          aria-pressed={mic !== 'off'}
          title={mic === 'off' ? 'Turn the mic on (M)' : 'Turn the mic off (M)'}
        >
          {mic === 'off' ? <MicOff /> : ICON_MIC}
          {MIC_WORD[micState]}
          {hearing ? (
            <span className="meter">
              {[0.6, 1, 0.8, 0.95, 0.7].map((m, i) => (
                <i key={i} style={{ transform: `scaleY(${Math.max(0.15, Math.min(1, micLevel * m * 1.6))})` }} />
              ))}
            </span>
          ) : null}
        </Button>
        <span className="state" style={{ color: statusColor }}>
          <i className="dot" />
          {STATUS_WORD[mode]}
        </span>
      </div>
      <div className={`heard ${showResponse && hideout.heard ? '' : 'dim'}`}>{showResponse && hideout.heard ? `“${hideout.heard}”` : ''}</div>
      {hideout.reply && showResponse ? (
        <div className="reply-fade">
          <HideoutReply
            reply={hideout.reply}
            voiced={hideout.voiced}
            words={hideout.words}
            waiting={state === 'thinking'}
            speaking={speaking}
            position={position}
          />
        </div>
      ) : hideout.heard && state === 'thinking' ? (
        <div className="reply">
          <span className="hint thinking">Thinking</span>
        </div>
      ) : (
        <div className="reply">
          <span key={hint} className="hint hint-swap">
            {mic === 'off' ? (
              <>
                {wakeOn ? <>Say <q>Hey Mighty</q> or press <kbd>M</kbd></> : <>Mic is off - press <kbd>M</kbd> to talk</>}
              </>
            ) : (
              <>
                Say <q>{hint}</q>
                {hideout.paused ? ' or press space' : ''}
              </>
            )}
          </span>
        </div>
      )}
      <div className={`steps ${showResponse ? '' : 'faded'}`}>
        {hideout.steps.length > 1 && showResponse
          ? hideout.steps.map((s, i) => (
              <span key={i} className="chip ok">
                {ICON_CHECK}
                {s}
              </span>
            ))
          : null}
        {hideout.paused || !showResponse ? null : <HideoutChain hops={hideout.chain} firstSoundMs={hideout.firstSoundMs} />}
      </div>
    </div>
  )
}

function useStage(): { W: number; H: number; s: number; rail: boolean } {
  const measure = (): { W: number; H: number; s: number; rail: boolean } => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    if (vw < RAIL_BELOW_PX) {
      const W = Math.max(RAIL.W, vw)
      return { W, H: Math.round((W * vh) / vw), s: vw / W, rail: true }
    }
    const W = Math.max(1800, Math.round((1080 * vw) / vh))
    const H = Math.max(1080, Math.round((W * vh) / vw))
    return { W, H, s: Math.min(vw / W, vh / H), rail: false }
  }
  const [layout, setLayout] = useState(measure)
  useEffect(() => {
    const onResize = (): void => setLayout(measure())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return layout
}

export function HideoutView({
  hideout,
  state,
  mic,
  wakeOn,
  onMicToggle,
  micLevel,
  mouthOpen,
  speaking,
  position
}: {
  hideout: HideoutState
  state: CompanionState
  mic: HideoutMic
  wakeOn: boolean
  onMicToggle: () => void
  micLevel: number
  mouthOpen: number
  speaking: boolean
  position: PlaybackClock
}): JSX.Element {
  const relay = useAgentRelay()
  const layout = useStage()
  const [now, setNow] = useState(() => Date.now())
  const [phase, setPhase] = useState<'booting' | 'entering' | 'ready'>('booting')
  const [still, setStill] = useState(false)
  const [expanded, setExpanded] = useState<HideoutExpandPanel | null>(null)
  const [hoverProject, setHoverProject] = useState<string | null>(null)
  const [hintIdx, setHintIdx] = useState(0)
  const [skin, setSkin] = useState<HideoutSkin>(() => (localStorage.getItem(MONO_SKIN_KEY) === 'mono' ? 'mono' : 'classic'))
  const flipSkin = (): void =>
    setSkin((v) => {
      const next = v === 'mono' ? 'classic' : 'mono'
      localStorage.setItem(MONO_SKIN_KEY, next)
      return next
    })

  useEffect(() => {
    const enter = setTimeout(() => setPhase('entering'), BOOT_MS)
    const ready = setTimeout(() => setPhase('ready'), BOOT_MS + 1200)
    const rotate = setInterval(() => setHintIdx((n) => n + 1), HINT_ROTATE_MS)
    return () => {
      clearTimeout(enter)
      clearTimeout(ready)
      clearInterval(rotate)
    }
  }, [])

  useEffect(() => {
    let t = setTimeout(() => setStill(true), STILL_MS)
    const onMove = (): void => {
      setStill(false)
      clearTimeout(t)
      t = setTimeout(() => setStill(true), STILL_MS)
    }
    window.addEventListener('pointermove', onMove)
    return () => {
      clearTimeout(t)
      window.removeEventListener('pointermove', onMove)
    }
  }, [])

  const windowed = useRef(HIDEOUT_WINDOW)
  useEffect(() => {
    if (!isHideoutFull(hideout.place) && !isHideoutSide(hideout.place)) windowed.current = hideout.place
  }, [hideout.place])
  const full = isHideoutFull(hideout.place)
  const side = isHideoutSide(hideout.place)
  const toggleFull = (): void => void control({ kind: 'place', place: full ? windowed.current : HIDEOUT_FULL })
  const toggleSide = (): void => void control({ kind: 'place', place: side ? windowed.current : HIDEOUT_SIDE })

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000)
    const onKey = (e: KeyboardEvent): void => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey
      if ((e.key === 'f' || e.key === 'F') && !typing) toggleFull()
      if ((e.key === 's' || e.key === 'S') && !typing) toggleSide()
      if ((e.key === 'm' || e.key === 'M') && !typing) onMicToggle()
      if ((e.key === 'v' || e.key === 'V') && !typing) flipSkin()
      if ((e.key === 'g' || e.key === 'G') && !typing) setExpanded((cur) => (cur === 'flow' ? null : 'flow'))
      if (e.key === 'Escape') {
        if (expanded) setExpanded(null)
        else void control({ kind: hideout.focus ? 'back' : 'close' })
      }
      if (e.key === ' ') {
        e.preventDefault()
        void control({ kind: hideout.paused ? 'resume' : 'pause' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      clearInterval(tick)
      window.removeEventListener('keydown', onKey)
    }
  }, [expanded, hideout.focus, hideout.paused, hideout.place, onMicToggle])

  const sessions = useMemo(() => (relay.status.agentSessions ?? []).filter((s) => !s.stale), [relay.status.agentSessions])
  const groups = useMemo(() => groupByProject(sessions, hideout.verdicts), [sessions, hideout.verdicts])
  const asks = useMemo(() => hideoutAsks(relay.pending, sessions), [relay.pending, sessions])
  const dayStart = new Date(now).setHours(0, 0, 0, 0)
  const answered = relay.resolved.filter((r) => r.resolvedAt && r.resolvedVia !== 'timeout').map((r) => r.resolvedAt as number)
  const arrived = [...relay.pending, ...relay.resolved].filter((r) => r.verb === 'ask' || r.verb === 'approve').map((r) => r.createdAt)
  const answeredToday = answered.filter((t) => t >= dayStart).length
  const stuck = groups.filter((g) => g.tone === 'stuck').length
  const working = groups.filter((g) => g.tone !== 'done').length

  const focus = hideout.focus
  const focusAsk = focus?.kind === 'ask' ? asks.find((a) => a.id === focus.id) : undefined
  const focusGroup = focus?.kind === 'agent' ? groups.find((g) => g.project === focus.project) : undefined
  const activeExpand = focusAsk || focusGroup ? null : expanded
  const focused = !!(focusAsk || focusGroup || activeExpand)
  const dismissFocus = (): void => {
    if (activeExpand) setExpanded(null)
    else void control({ kind: 'back' })
  }
  const openPanel = (panel: HideoutExpandPanel): void => {
    if (hideout.focus) void control({ kind: 'back' })
    setExpanded((cur) => (cur === panel ? null : panel))
  }
  const hotProject = focusGroup?.project ?? focusAsk?.project
  const groupOf = (project: string | null): Group | undefined => groups.find((g) => g.project === project)

  const mode: HideoutOrbState = hideout.paused ? 'paused' : state
  const level = hideout.paused ? 0 : state === 'talking' ? mouthOpen : state === 'listening' ? micLevel : 0
  const micState = mic === 'on' && hideout.paused ? 'muted' : mic
  const home = layout.rail
    ? { x: layout.W / 2, y: RAIL.orbY, k: RAIL.orbK }
    : focused
      ? { x: layout.W - 170, y: layout.H / 2, k: 56 / ORB_R } : { x: layout.W / 2, y: Math.round(layout.H * 0.435), k: 1 }
  const d = new Date(now)
  const hints = groups.length
    ? ['what needs me', `show ${groups[0].project}`, 'status', 'recap']
    : ['status', 'recap', 'help']
  const hint = hideout.paused ? 'resume' : hints[hintIdx % hints.length]
  const voice: HideoutVoiceProps = { hideout, state, mode, mic, micState, wakeOn, onMicToggle, micLevel, speaking, position, hint }

  if (skin === 'mono')
    return (
      <HideoutMono
        hideout={hideout}
        groups={groups}
        asks={asks}
        voice={voice}
        level={level}
        layout={layout}
        now={now}
        answered={answered}
        arrived={arrived}
        focusAsk={focusAsk}
        focusGroup={focusGroup}
        phase={phase}
        still={still}
        full={full}
        side={side}
        onFull={toggleFull}
        onSide={toggleSide}
        onSkin={flipSkin}
      />
    )

  return (
    <div className={`hideout ${phase} ${focused ? 'focus' : ''} ${still && !layout.rail ? 'still' : ''} ${layout.rail ? 'rail' : ''}`}>
      <div className="stage" style={{ width: layout.W, height: layout.H, transform: `translate(-50%, -50%) scale(${layout.s})` }}>
        <div
          className="orb-wrap"
          style={{ width: ORB_BOX_PX, height: ORB_BOX_PX, transform: `translate(${home.x - ORB_BOX_PX / 2}px, ${home.y - ORB_BOX_PX / 2}px) scale(${home.k})` }}
        >
          <HideoutOrb state={mode} level={level} scale={layout.s * home.k} />
        </div>

        <header className="topbar">
          <div className="brand">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
              <circle cx="12" cy="12" r="10" opacity=".35" />
              <circle cx="12" cy="12" r="5.5" opacity=".7" />
              <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
            </svg>
            MightyMouse <span className="tag">{HIDEOUT_NAME}</span>
          </div>
          <div className="summary">
            <span>
              <b key={`w-${working}`} className="num-pop">{working}</b>working
            </span>
            <span className={`needs ${asks.length ? 'hot' : ''}`}>
              <b key={`n-${asks.length}`} className="num-pop">{asks.length}</b>need you
            </span>
            {stuck ? (
              <span className="stuckn">
                <b key={`s-${stuck}`} className="num-pop">{stuck}</b>stuck
              </span>
            ) : null}
            <span>
              <b key={`a-${answeredToday}`} className="num-pop">{answeredToday}</b>answered today
            </span>
          </div>
          <div className="clock">
            <div className="t">{d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
            <div className="d">{d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          </div>
        </header>

        <div className="cols" style={layout.rail ? { top: RAIL.colsTop } : undefined}>
          <aside className="panel agents">
            <section className="agent-list">
              <div className="ph">
                Agents <b>{groups.length}</b>
              </div>
              {groups.length ? (
                groups.slice(0, 8).map((g) => (
                  <Button
                    key={g.project}
                    variant="bare"
                    className={`agent ${g.tone} ${g.project === hotProject || g.project === hoverProject ? 'hot' : ''}`}
                    onMouseEnter={() => setHoverProject(g.project)}
                    onMouseLeave={() => setHoverProject((cur) => (cur === g.project ? null : cur))}
                    onClick={() => void control({ kind: 'focus', focus: { kind: 'agent', project: g.project } })}
                  >
                    <Avatar name={g.project} session={g.lead} />
                    <span className="name">{g.project}</span>
                    <span className="verdict">
                      <i />
                      {g.word}
                    </span>
                    <span className="doing">{g.lead.tldr ?? g.lead.stated ?? g.lead.label}</span>
                    <span className="meta">
                      {[g.sessions.length > 1 ? `${g.sessions.length} agents` : g.lead.model, g.lead.since ? ago(g.lead.since, now) : ''].filter(Boolean).join(' · ')}
                    </span>
                    <span className="bar">
                      <i style={{ width: `${Math.round((g.progress ?? 0) * 100)}%` }} />
                    </span>
                  </Button>
                ))
              ) : (
                <div className="empty">No agents running. Start one in your terminal and it shows up here.</div>
              )}
            </section>
            <HideoutFlowCard
              sessions={sessions}
              hideout={hideout}
              highlightedProject={hoverProject}
              onHoverProject={setHoverProject}
              onExpand={() => openPanel('flow')}
            />
            <HideoutVitalsCard v={hideout.vitals} onExpand={() => openPanel('vitals')} />
          </aside>

          <aside className="panel right">
            <section>
              <div className="ph">
                Needs you <b>{asks.length}</b>
              </div>
              {asks.length ? (
                asks.slice(0, 3).map((a, i) => (
                  <div key={a.id} className={`ask ${i ? 'compact' : ''}`}>
                    <Button
                      variant="bare"
                      className="ask-head-tap"
                      onClick={() => void control({ kind: 'focus', focus: { kind: 'ask', id: a.id } })}
                      title="Expand decision"
                    >
                      <div className="who">
                        <Avatar name={a.project ?? 'Agent'} session={groupOf(a.project)?.lead} />
                        {a.project ?? 'An agent'}
                        <span className="age">{ago(a.createdAt, now)}</span>
                      </div>
                      <div className="q">{a.question}</div>
                    </Button>
                    <OptRows ask={a} />
                  </div>
                ))
              ) : (
                <div className="empty">Nothing is waiting on you.</div>
              )}
              {asks.length > 3 ? <div className="empty">+{asks.length - 3} more - say next</div> : null}
            </section>
            <section className="expandable">
              <Button variant="bare" className="panel-tap" onClick={() => openPanel('today')} title="Expand today's activity and spend">
                <div className="ph">
                  Today
                  <span className="exp-ico" aria-hidden>
                    <Maximize2 size={12} />
                  </span>
                </div>
                <TodayChart answered={answered} arrived={arrived} hideout={hideout} now={now} />
              </Button>
            </section>
            <section>
              <div className="ph">Just now</div>
              {hideout.feed.slice(0, 3).map((f) => {
                const match = groups.find((g) => f.text.toLowerCase().includes(g.project.toLowerCase()))
                return match ? (
                  <Button
                    key={f.at + f.text}
                    variant="bare"
                    className="event event-tap"
                    onMouseEnter={() => setHoverProject(match.project)}
                    onMouseLeave={() => setHoverProject((cur) => (cur === match.project ? null : cur))}
                    onClick={() => void control({ kind: 'focus', focus: { kind: 'agent', project: match.project } })}
                  >
                    <i className="pip" />
                    <span>{f.text}</span>
                    <time>{ago(f.at, now)}</time>
                  </Button>
                ) : (
                  <div key={f.at + f.text} className="event">
                    <i className="pip" />
                    <span>{f.text}</span>
                    <time>{ago(f.at, now)}</time>
                  </div>
                )
              })}
            </section>
            <HideoutPlansSection
              plans={hideout.plans}
              refreshing={hideout.plansRefreshing}
              now={now}
              onRefresh={() => void control({ kind: 'refreshPlans' })}
              onExpand={() => openPanel('plans')}
            />
          </aside>
        </div>

        <div className="voice" style={{ top: layout.rail ? RAIL.voiceTop : Math.round(layout.H * 0.435 + ORB_R * 2.16) }}>
          <HideoutVoice {...voice} />
        </div>

        {focused ? <div className="focus-scrim" onClick={dismissFocus} aria-hidden /> : null}

        <div className="focus-layer" style={layout.rail ? { top: RAIL.colsTop } : undefined}>
          {focusAsk ? <AskFocus ask={focusAsk} session={groupOf(focusAsk.project)?.lead} now={now} /> : null}
          {focusGroup ? <AgentFocus group={focusGroup} hideout={hideout} now={now} /> : null}
          {activeExpand === 'flow' ? (
            <HideoutFlowFocus
              sessions={sessions}
              hideout={hideout}
              onSelectProject={(project) => {
                setExpanded(null)
                void control({ kind: 'focus', focus: { kind: 'agent', project } })
              }}
              onClose={() => setExpanded(null)}
            />
          ) : null}
          {activeExpand === 'plans' ? (
            <HideoutPlansFocus
              plans={hideout.plans}
              sessions={sessions}
              refreshing={hideout.plansRefreshing}
              now={now}
              onRefresh={() => void control({ kind: 'refreshPlans' })}
              onClose={() => setExpanded(null)}
            />
          ) : null}
          {activeExpand === 'today' ? (
            <HideoutTodayFocus answered={answered} arrived={arrived} hideout={hideout} now={now} onClose={() => setExpanded(null)} />
          ) : null}
          {activeExpand === 'vitals' ? <HideoutVitalsFocus v={hideout.vitals} onClose={() => setExpanded(null)} /> : null}
        </div>
      </div>

      <div className="grab">
        <i />
        <div className={`corner ${side ? 'in-side' : ''}`}>
          <Button variant="bare" className="sidebtn" onClick={toggleSide} aria-label={side ? 'Leave side view' : 'Side view'} title={side ? 'Leave side view (S)' : 'Side view (S)'}>
            {side ? <PanelRightClose /> : <PanelRight />}
          </Button>
          <Button variant="bare" className="max" onClick={toggleFull} aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen (F)' : 'Full screen (F)'}>
            {full ? ICON_SHRINK : ICON_EXPAND}
          </Button>
        </div>
      </div>
      <nav className="controls" aria-label={`${HIDEOUT_NAME} controls`}>
        {focused ? (
          <Button variant="bare" onClick={dismissFocus}>
            Back
          </Button>
        ) : null}
        <Button variant="bare" className={activeExpand === 'flow' ? 'on' : ''} onClick={() => openPanel('flow')} title="Show agent resource flow diagram">
          Flow <kbd>G</kbd>
        </Button>
        <Button variant="bare" onClick={flipSkin} title="Switch to the black and white look">
          Look: Classic <kbd>V</kbd>
        </Button>
        <Button variant="bare" onClick={toggleFull}>
          {full ? 'Exit full screen' : 'Full screen'} <kbd>F</kbd>
        </Button>
        <Button variant="bare" className={hideout.paused ? 'on' : ''} onClick={() => void control({ kind: hideout.paused ? 'resume' : 'pause' })}>
          {hideout.paused ? 'Resume' : 'Pause'} <kbd>space</kbd>
        </Button>
        <Button variant="bare" onClick={() => void control({ kind: 'close' })}>
          Exit <kbd>esc</kbd>
        </Button>
      </nav>
    </div>
  )
}
