import type { AgentTranscriptTurn } from '../../../shared/types'
import { findPaths, hrefToPath, isMediaPath } from './local-path'

export interface TerminalMediaAnchor {
  label: string
  path: string
}

const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g

export function transcriptMediaAnchors(
  turns: readonly AgentTranscriptTurn[],
  cwd?: string
): TerminalMediaAnchor[] {
  const out: TerminalMediaAnchor[] = []
  for (const turn of turns) {
    if (turn.role === 'tool' && turn.files?.length) {
      const label = turn.text.trim()
      if (!label) continue
      for (const path of turn.files) {
        if (isMediaPath(path)) out.push({ label, path })
      }
      continue
    }
    if (!turn.text.includes('![')) continue
    for (const m of turn.text.matchAll(MARKDOWN_IMAGE)) {
      const label = m[1].trim()
      const path = hrefToPath(m[2], cwd)
      if (label && path && isMediaPath(path)) out.push({ label, path })
    }
  }
  return out
}

export type Link = { start: number; end: number; href: string; kind: 'url' | 'path' }

const URL_PATTERN = /https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}]/g
const OPEN_URL = /https?:\/\/[^\s<>"'`│]*$/
const OPEN_PATH = /(?<![\w/.~-])[\w.@%+~-]*\/[\w.@%+~/-]*$/
const FINISHED_FILE = /\/[^/]*\.[A-Za-z][A-Za-z0-9]{1,4}$/
const BREAK_CHAR = /[-/?&=_%#+]$/
const NEXT_TOKEN = /^(\s*)([\w\-./?=&%#~+:@,;!$*()[\]]+)/
const LIST_MARKER = /^(?:[-*+]|\d+[.)])$/
const NEW_LINK = /^(?:https?:\/\/|~\/|\/(?:Users|private|tmp|var|opt|Volumes|Applications|Library)\/)/
const EDGE_SLACK_COLS = 6
const EDGE_LOOK_ROWS = 8

function findLinks(plain: string, cwd?: string): Link[] {
  if (!plain.includes('/')) return []
  const links: Link[] = [...plain.matchAll(URL_PATTERN)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    href: m[0],
    kind: 'url'
  }))
  for (const p of findPaths(plain, cwd)) {
    if (!links.some((l) => p.start < l.end && p.end > l.start))
      links.push({ start: p.start, end: p.end, href: p.path, kind: 'path' })
  }
  return links
}

function paragraphEdge(plain: readonly string[], row: number): number {
  let edge = 0
  for (const step of [-1, 1]) {
    for (let i = row; Math.abs(i - row) <= EDGE_LOOK_ROWS && plain[i]?.trim(); i += step)
      edge = Math.max(edge, plain[i].trimEnd().length)
  }
  return edge
}

function continuesOnNextRow(
  joined: string,
  plain: readonly string[],
  row: number,
  cols: number,
  cwd?: string
): boolean {
  const isUrl = OPEN_URL.test(joined)
  if (!isUrl && (!OPEN_PATH.test(joined) || FINISHED_FILE.test(joined))) return false
  const token = NEXT_TOKEN.exec(plain[row + 1] ?? '')?.[2]
  if (!token || LIST_MARKER.test(token)) return false
  if (NEW_LINK.test(token) && !/\/private$/.test(joined)) return false
  const width = plain[row].trimEnd().length
  const cutAtEdge = width >= cols - EDGE_SLACK_COLS && width >= paragraphEdge(plain, row)
  const brokeAtMark = BREAK_CHAR.test(joined) && width + token.length >= cols - EDGE_SLACK_COLS
  if (!cutAtEdge && !brokeAtMark) return false
  return findLinks(joined + token, cwd).some((l) => l.start < joined.length && l.end > joined.length)
}

export function findScreenLinks(plain: readonly string[], cols: number, cwd?: string): Link[][] {
  const perRow: Link[][] = plain.map(() => [])
  for (let row = 0; row < plain.length; row++) {
    if (!plain[row].includes('/')) continue
    let joined = plain[row].trimEnd()
    const parts = [{ row, at: 0, col: 0, length: joined.length }]
    while (continuesOnNextRow(joined, plain, row, cols, cwd)) {
      row++
      const text = plain[row].trim()
      parts.push({ row, at: joined.length, col: plain[row].length - plain[row].trimStart().length, length: text.length })
      joined += text
    }
    for (const link of findLinks(joined, cwd)) {
      for (const p of parts) {
        const start = Math.max(link.start, p.at)
        const end = Math.min(link.end, p.at + p.length)
        if (start < end) perRow[p.row].push({ ...link, start: p.col + start - p.at, end: p.col + end - p.at })
      }
    }
  }
  return perRow
}

export function lightWholeLink(box: HTMLElement | null, link: HTMLElement | null): void {
  const href = link?.dataset.href
  const lit = new Set<Element>()
  const row = link?.closest('.agent-screen-line')
  if (href && row) {
    const collect = (el: Element): boolean => {
      const parts = [...el.querySelectorAll<HTMLElement>('[data-href]')].filter((s) => s.dataset.href === href)
      parts.forEach((s) => lit.add(s))
      return parts.length > 0
    }
    collect(row)
    for (let el = row.previousElementSibling; el && collect(el); ) el = el.previousElementSibling
    for (let el = row.nextElementSibling; el && collect(el); ) el = el.nextElementSibling
  }
  box?.querySelectorAll('[data-link-lit]').forEach((el) => {
    if (!lit.has(el)) el.removeAttribute('data-link-lit')
  })
  lit.forEach((el) => el.setAttribute('data-link-lit', ''))
}
