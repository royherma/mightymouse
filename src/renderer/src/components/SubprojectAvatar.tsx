import { useEffect, useState } from 'react'
import type { AgentRelaySessionInfo, AgentTranscriptTurn, SubprojectInfo } from '../../../shared/types'

const GENERIC_SUBFOLDERS = new Set([
  'src',
  'app',
  'apps',
  'web',
  'docs',
  'lib',
  'bin',
  'out',
  'tmp',
  'scripts',
  'assets',
  'public',
  'data',
  'test',
  'tests',
  'shared',
  'packages',
  'config',
  'tools',
  'notes',
  'site',
  'videos',
  'company',
  'money',
  'undefined',
  'experiments'
])

const TONES = ['blue', 'green', 'amber', 'accent', 'red'] as const
type Tone = (typeof TONES)[number]

const subprojectCache = new Map<string, SubprojectInfo[]>()
const inflight = new Map<string, Promise<SubprojectInfo[]>>()
const listeners = new Set<() => void>()
let subscribed = false

function ensureProjectsListener(): void {
  if (subscribed) return
  subscribed = true
  window.api.mighty?.onProjectsChanged?.(() => {
    subprojectCache.clear()
    inflight.clear()
    for (const fn of listeners) fn()
  })
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSubprojects(projectId: string | undefined, enabled: boolean): SubprojectInfo[] {
  const [rev, setRev] = useState(0)
  const cached = projectId && enabled ? subprojectCache.get(projectId) : undefined
  const [fetched, setFetched] = useState<{ id: string; items: SubprojectInfo[] } | null>(null)
  useEffect(() => {
    if (!projectId || !enabled) return
    ensureProjectsListener()
    const bump = (): void => setRev((n) => n + 1)
    listeners.add(bump)
    return () => {
      listeners.delete(bump)
    }
  }, [projectId, enabled])
  useEffect(() => {
    if (!projectId || !enabled || cached) return
    let live = true
    let pending = inflight.get(projectId)
    if (!pending) {
      pending = window.api.mighty
        .listSubprojects(projectId)
        .then((res) => {
          subprojectCache.set(projectId, res)
          return res
        })
        .catch(() => [])
        .finally(() => inflight.delete(projectId))
      inflight.set(projectId, pending)
    }
    void pending.then((res) => {
      if (live) setFetched({ id: projectId, items: res })
    })
    return () => {
      live = false
    }
  }, [projectId, enabled, cached, rev])
  if (!projectId || !enabled) return []
  return cached ?? (fetched?.id === projectId ? fetched.items : [])
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function textPattern(name: string): RegExp[] {
  const lower = name.toLowerCase()
  if (lower.startsWith('_') || GENERIC_SUBFOLDERS.has(lower) || lower.length < 3) return []
  const patterns: RegExp[] = []
  const parts = lower.split(/[-_\s]+/).filter(Boolean)
  if (parts.length > 1) {
    patterns.push(new RegExp(`\\b${parts.map(escapeRegExp).join('[-_\\s]*')}\\b`, 'gi'))
  }
  const compact = lower.replace(/[^a-z0-9]/g, '')
  if (compact.length >= 4) {
    patterns.push(new RegExp(`\\b${escapeRegExp(compact)}\\b`, 'gi'))
  }
  patterns.push(new RegExp(`\\b${escapeRegExp(lower)}\\b`, 'gi'))
  return patterns
}

function matchTextSubs(haystack: string, ordered: SubprojectInfo[]): SubprojectInfo[] {
  let rest = haystack
  const hits: SubprojectInfo[] = []
  for (const sub of ordered) {
    let matched = false
    for (const re of textPattern(sub.name)) {
      if (re.test(rest)) {
        matched = true
        rest = rest.replace(re, ' ')
      }
    }
    if (matched) hits.push(sub)
  }
  return hits
}

function hasRealFullPath(lower: string, folder: string): boolean {
  for (const sep of ['/', '\\']) {
    const prefix = `${folder}${sep}`
    let idx = lower.indexOf(prefix)
    while (idx !== -1) {
      const after = lower.slice(idx + prefix.length)
      if (!after.startsWith('node_modules/') && !after.startsWith('node_modules\\')) return true
      idx = lower.indexOf(prefix, idx + prefix.length)
    }
  }
  return false
}

function folderPathWeight(text: string, sub: SubprojectInfo): number {
  const lower = text.toLowerCase()
  const folder = sub.folder.toLowerCase()
  if (hasRealFullPath(lower, folder)) return 4
  const name = sub.name.toLowerCase()
  if (name.startsWith('_') || GENERIC_SUBFOLDERS.has(name) || name.length < 3) return 0
  const rel = new RegExp(`(?:^|[\\s"'\`(,=:])(?:[a-z0-9._-]+/)*${escapeRegExp(name)}/([^\\s"'\`),;:]*)`, 'gi')
  let m: RegExpExecArray | null
  while ((m = rel.exec(lower)) !== null) {
    if (!m[1].startsWith('node_modules/') && m[1] !== 'node_modules') return 3
  }
  return 0
}

const DOMINANCE_SHARE = 0.55
const MULTI_PROJECT_SHARE = 0.65
const ABS_PATH_RE = /(?:~\/|\/[a-z0-9._-]+\/)[^\s"'`),;:]*/gi

// eslint-disable-next-line react-refresh/only-export-components
export function matchSubproject(
  subprojects: SubprojectInfo[],
  session: AgentRelaySessionInfo,
  turns: AgentTranscriptTurn[]
): SubprojectInfo | null {
  if (subprojects.length === 0) return null
  const ordered = [...subprojects].sort((a, b) => b.name.length - a.name.length)
  const cwd = session.cwd?.toLowerCase()
  if (cwd) {
    const byCwd = ordered.find((s) => {
      const folder = s.folder.toLowerCase()
      return cwd === folder || cwd.startsWith(`${folder}/`) || cwd.startsWith(`${folder}\\`)
    })
    if (byCwd) return byCwd
  }

  const meta = [session.aiTitle, session.label, session.stated, session.tldr].filter(Boolean).join(' ')
  if (meta) {
    const metaHits = matchTextSubs(meta, ordered)
    if (metaHits.length === 1) return metaHits[0]
  }

  const recent = turns.slice(-24)
  const tally = new Map<SubprojectInfo, { score: number; pathTurns: number; lastIdx: number }>()
  const add = (sub: SubprojectInfo, points: number, isPath: boolean, idx: number): void => {
    const cur = tally.get(sub)
    if (cur) {
      cur.score += points
      if (isPath) cur.pathTurns += 1
      if (idx > cur.lastIdx) cur.lastIdx = idx
    } else {
      tally.set(sub, { score: points, pathTurns: isPath ? 1 : 0, lastIdx: idx })
    }
  }

  for (let i = 0; i < recent.length; i++) {
    const turn = recent[i]
    const fileList = turn.files?.join('\n') ?? ''
    const pathHitInTurn = new Set<SubprojectInfo>()
    for (const sub of ordered) {
      const w = Math.max(fileList ? folderPathWeight(fileList, sub) : 0, folderPathWeight(turn.text, sub))
      if (w > 0) {
        add(sub, w, true, i)
        pathHitInTurn.add(sub)
      }
    }

    const body = (turn.recap ? `${turn.recap} ${turn.text}` : turn.text).replace(ABS_PATH_RE, ' ')
    const textHits = matchTextSubs(body, ordered)
    if (textHits.length <= 2) {
      for (const sub of textHits) {
        if (!pathHitInTurn.has(sub)) add(sub, 1, false, i)
      }
    }
  }

  if (tally.size === 0) return null
  const ranked = [...tally.entries()].sort(
    (a, b) =>
      b[1].score - a[1].score ||
      Number(b[1].pathTurns > 0) - Number(a[1].pathTurns > 0) ||
      b[1].lastIdx - a[1].lastIdx
  )
  const [topSub, top] = ranked[0]
  if (ranked.length === 1) return topSub

  const [, second] = ranked[1]
  const total = ranked.reduce((sum, [, v]) => sum + v.score, 0)
  if (ranked.length >= 3) {
    return top.pathTurns >= 2 && top.score >= second.score * 2 && top.score / total >= MULTI_PROJECT_SHARE
      ? topSub
      : null
  }
  if (top.score >= second.score * 2 && top.score / total >= DOMINANCE_SHARE) return topSub
  if (top.pathTurns > 0 && second.pathTurns > 0 && top.score === second.score) return topSub

  return null
}

function monogram(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase()
  const clean = words[0] ?? name
  return clean.slice(0, 2).toUpperCase()
}

function toneFor(name: string): Tone {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
  return TONES[Math.abs(hash) % TONES.length]
}

export function SubprojectAvatar({
  subproject,
  size = 16,
  title = subproject.name
}: {
  subproject: SubprojectInfo
  size?: number
  title?: string
}): React.JSX.Element {
  const [failedPath, setFailedPath] = useState<string | null>(null)
  const showImg = Boolean(subproject.imagePath) && failedPath !== subproject.imagePath
  if (showImg && subproject.imagePath) {
    return (
      <img
        src={window.api.mediaUrl(subproject.imagePath)}
        alt={subproject.name}
        title={title}
        onError={() => setFailedPath(subproject.imagePath ?? null)}
        className="subproject-avatar subproject-avatar-img"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      className="subproject-avatar subproject-avatar-monogram"
      data-tone={toneFor(subproject.name)}
      title={title}
      aria-label={subproject.name}
      style={{ width: size, height: size }}
    >
      {monogram(subproject.name)}
    </span>
  )
}
