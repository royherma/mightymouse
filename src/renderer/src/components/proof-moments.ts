import type { AgentTranscriptTurn } from '../../../shared/types'
import { findPaths, isMediaPath } from './local-path'

const URL_RE = /https?:\/\/[^\s<>()"'`\]]+/g

export interface ProofMoment {
  at: number
  who: 'You' | 'Agent'
  media: string[]
  links: string[]
}

export function proofMoments(turns: readonly AgentTranscriptTurn[], cwd?: string): ProofMoment[] {
  const seen = new Set<string>()
  const fresh = (key: string): boolean => !seen.has(key) && !!seen.add(key)
  const moments: ProofMoment[] = []
  for (const turn of [...turns].reverse()) {
    if (turn.role === 'tool') continue
    const paths = [...(turn.files ?? []), ...findPaths(turn.text, cwd).map((f) => f.path)]
    const media = paths.filter(isMediaPath).filter(fresh)
    const links =
      turn.role === 'agent'
        ? [...turn.text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,:;!?*_]+$/, '')).filter(fresh)
        : []
    if (media.length || links.length) {
      moments.push({ at: turn.at, who: turn.role === 'you' ? 'You' : 'Agent', media, links })
    }
  }
  return moments
}
