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
  'notes'
])

const TONES = ['blue', 'green', 'amber', 'accent', 'red'] as const
type Tone = (typeof TONES)[number]

const subprojectCache = new Map<string, SubprojectInfo[]>()
const inflight = new Map<string, Promise<SubprojectInfo[]>>()

export function useSubprojects(projectId: string | undefined, enabled: boolean): SubprojectInfo[] {
  const [items, setItems] = useState<SubprojectInfo[]>(() =>
    projectId && enabled ? (subprojectCache.get(projectId) ?? []) : []
  )
  useEffect(() => {
    if (!projectId || !enabled) {
      setItems([])
      return
    }
    const cached = subprojectCache.get(projectId)
    if (cached) {
      setItems(cached)
      return
    }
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
      if (live) setItems(res)
    })
    return () => {
      live = false
    }
  }, [projectId, enabled])
  return items
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchesText(haystack: string, name: string): boolean {
  const lower = name.toLowerCase()
  if (GENERIC_SUBFOLDERS.has(lower) || lower.length < 3) return false
  const parts = lower.split(/[-_\s]+/).filter(Boolean)
  if (parts.length > 1) {
    const spaced = new RegExp(`\\b${parts.map(escapeRegExp).join('[-_\\s]*')}\\b`, 'i')
    if (spaced.test(haystack)) return true
  }
  const compact = lower.replace(/[^a-z0-9]/g, '')
  if (compact.length >= 4) {
    const word = new RegExp(`\\b${escapeRegExp(compact)}\\b`, 'i')
    if (word.test(haystack)) return true
  }
  const exact = new RegExp(`\\b${escapeRegExp(lower)}\\b`, 'i')
  return exact.test(haystack)
}

function matchesFolderPath(text: string, sub: SubprojectInfo): boolean {
  const lower = text.toLowerCase()
  const folder = sub.folder.toLowerCase()
  if (lower.includes(`${folder}/`) || lower.includes(`${folder}\\`)) return true
  const name = sub.name.toLowerCase()
  if (GENERIC_SUBFOLDERS.has(name) || name.length < 3) return false
  return lower.includes(`/${name}/`)
}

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
    const byMeta = ordered.find((s) => matchesText(meta, s.name))
    if (byMeta) return byMeta
  }

  const recent = turns.slice(-24)
  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i]
    const fileList = turn.files?.join('\n') ?? ''
    for (const sub of ordered) {
      if ((fileList && matchesFolderPath(fileList, sub)) || matchesFolderPath(turn.text, sub)) {
        return sub
      }
    }
  }

  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i]
    const body = turn.recap ? `${turn.recap} ${turn.text}` : turn.text
    const byTurn = ordered.find((s) => matchesText(body, s.name))
    if (byTurn) return byTurn
  }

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
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [subproject.imagePath])
  const showImg = Boolean(subproject.imagePath) && !failed
  if (showImg && subproject.imagePath) {
    return (
      <img
        src={window.api.mediaUrl(subproject.imagePath)}
        alt={subproject.name}
        title={title}
        onError={() => setFailed(true)}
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
