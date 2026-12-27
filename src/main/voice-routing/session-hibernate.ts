import { execFile } from 'child_process'
import { totalmem } from 'os'
import { devLog } from '../../shared/env'
import { sessionIsCompacting } from '../../shared/relay-status'
import type { AgentRelaySessionInfo } from '../../shared/types'
import { resolveBinary } from '../platform'
import { hibernateIdlePtys } from '../pty/pty-manager'
import { daemonHibernateIdlePtys, isDaemonConnected } from '../pty/pty-daemon-client'

export type HibernateSession = AgentRelaySessionInfo & { pinned?: boolean }

let getRelaySessions: () => HibernateSession[] = () => []

export function setHibernateSessionProvider(fn: () => HibernateSession[]): void {
  getRelaySessions = fn
}

export function defaultWarmPoolSize(totalMemBytes = totalmem()): number {
  const gb = totalMemBytes / 1024 ** 3
  return Math.max(4, Math.min(24, Math.floor(gb / 2.5)))
}

export const HIBERNATE_DEFAULTS = {
  warmPoolSize: defaultWarmPoolSize(),
  minIdleMs: 2 * 60 * 60_000,
  maxIdleMs: 24 * 60 * 60_000,
  minIntervalMs: 5 * 60_000,
  spawnIntervalMs: 60_000
} as const

export interface TmuxSessionSnapshot {
  name: string
  attached: number
  createdMs: number
  activityMs: number
  keep: boolean
  paneIds: string[]
}

export interface HibernateOptions {
  warmPoolSize?: number
  minIdleMs?: number
  maxIdleMs?: number
}

export function parseTmuxPanes(stdout: string): TmuxSessionSnapshot[] {
  const byName = new Map<string, TmuxSessionSnapshot>()
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const [name, attachedRaw, createdRaw, activityRaw, keepRaw, paneId] = line.split(/[\t|]/)
    if (!name || !paneId) continue
    const existing = byName.get(name)
    if (existing) {
      existing.paneIds.push(paneId)
      existing.activityMs = Math.max(existing.activityMs, (Number(activityRaw) || 0) * 1000)
      continue
    }
    byName.set(name, {
      name,
      attached: Number(attachedRaw) || 0,
      createdMs: (Number(createdRaw) || 0) * 1000,
      activityMs: (Number(activityRaw) || 0) * 1000,
      keep: keepRaw === '1',
      paneIds: [paneId]
    })
  }
  return [...byName.values()]
}

export function pickSessionsToHibernate(
  sessions: TmuxSessionSnapshot[],
  workingPanes: ReadonlySet<string>,
  now: number,
  opts: HibernateOptions = {}
): string[] {
  const warmPoolSize = opts.warmPoolSize ?? HIBERNATE_DEFAULTS.warmPoolSize
  const minIdleMs = opts.minIdleMs ?? HIBERNATE_DEFAULTS.minIdleMs
  const maxIdleMs = opts.maxIdleMs ?? HIBERNATE_DEFAULTS.maxIdleMs

  const eligible = sessions
    .filter((s) => {
      if (!s.name.startsWith('mm-')) return false
      if (s.attached > 0 || s.keep) return false
      if (s.paneIds.some((p) => workingPanes.has(p))) return false
      if (now - s.createdMs < minIdleMs) return false
      if (now - s.activityMs < minIdleMs) return false
      return true
    })
    .sort((a, b) => b.activityMs - a.activityMs)

  const toKill: string[] = []
  for (let i = 0; i < eligible.length; i++) {
    const s = eligible[i]
    if (i >= warmPoolSize || now - s.activityMs >= maxIdleMs) {
      toKill.push(s.name)
    }
  }
  return toKill
}

function runTmux(tmux: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(tmux, args, { encoding: 'utf8', timeout: 3_000 }, (err, stdout) => {
      resolve(err ? null : stdout ?? '')
    })
  })
}

let inFlight = false
let lastRunAt = 0

export async function hibernateIdleSessions(opts: HibernateOptions = {}): Promise<string[]> {
  if (inFlight) return []
  inFlight = true
  lastRunAt = Date.now()
  try {
    const now = Date.now()
    const workingPanes = new Set<string>()
    const workingPtys = new Set<string>()
    const relayIdleAt = new Map<string, number>()
    const ptyIdleAt: Record<string, number> = {}
    for (const s of getRelaySessions()) {
      if (s.staleSince !== undefined) continue
      const pane = s.origin?.tmuxPane
      const ptyId = s.origin?.ptyId
      const active =
        s.busySince !== undefined ||
        (s.waiting ?? 0) > 0 ||
        sessionIsCompacting(s, now) ||
        s.pinned === true
      if (active) {
        if (pane) workingPanes.add(pane)
        if (ptyId) workingPtys.add(ptyId)
      } else if (pane || ptyId) {
        const ts = Math.max(
          s.lastTurnEndedAt ?? 0,
          s.lastActivityAt ?? 0,
          s.handedBackAt ?? 0,
          s.idleSince ?? 0,
          s.since ?? 0
        )
        if (pane) relayIdleAt.set(pane, Math.max(relayIdleAt.get(pane) ?? 0, ts))
        if (ptyId) ptyIdleAt[ptyId] = Math.max(ptyIdleAt[ptyId] ?? 0, ts)
      }
    }

    const resolvedOpts: Required<HibernateOptions> = {
      warmPoolSize: opts.warmPoolSize ?? HIBERNATE_DEFAULTS.warmPoolSize,
      minIdleMs: opts.minIdleMs ?? HIBERNATE_DEFAULTS.minIdleMs,
      maxIdleMs: opts.maxIdleMs ?? HIBERNATE_DEFAULTS.maxIdleMs
    }
    const killed = hibernateIdlePtys(workingPtys, resolvedOpts, ptyIdleAt)
    if (isDaemonConnected()) {
      const daemonKilled = await daemonHibernateIdlePtys(workingPtys, resolvedOpts, ptyIdleAt)
      killed.push(...daemonKilled)
    }
    const tmux = resolveBinary('tmux')
    if (!tmux) return killed

    // Without LANG tmux prints tabs as "_", and session_activity ignores output while detached.
    const format =
      '#{session_name}|#{session_attached}|#{session_created}|#{window_activity}|#{@mm_keep}|#{pane_id}'
    const stdout = await runTmux(tmux, ['list-panes', '-a', '-F', format])
    if (!stdout) return killed

    // TUI agents (agy/codex) repaint while idle, keeping tmux window_activity fresh; trust relay idle time when present.
    const snapshots = parseTmuxPanes(stdout).map((snap) => {
      let knownIdle = -1
      for (const p of snap.paneIds) {
        const ts = relayIdleAt.get(p)
        if (ts !== undefined) knownIdle = Math.max(knownIdle, ts)
      }
      if (knownIdle < 0) return snap
      return { ...snap, activityMs: Math.max(snap.createdMs, knownIdle) }
    })

    const targets = pickSessionsToHibernate(snapshots, workingPanes, now, opts)
    for (const name of targets) {
      const res = await runTmux(tmux, ['kill-session', '-t', name])
      if (res !== null) killed.push(name)
    }
    if (killed.length > 0) {
      devLog.log('[routing] hibernated idle sessions', { count: killed.length, sessions: killed })
    }
    return killed
  } finally {
    inFlight = false
  }
}

export function scheduleHibernateIdleSessions(reason: 'spawn' | 'sweep'): void {
  if (process.env.VITEST) return
  const gap = reason === 'spawn' ? HIBERNATE_DEFAULTS.spawnIntervalMs : HIBERNATE_DEFAULTS.minIntervalMs
  if (Date.now() - lastRunAt < gap) return
  void hibernateIdleSessions().catch((err) => devLog.warn('[routing] hibernate failed:', err))
}
