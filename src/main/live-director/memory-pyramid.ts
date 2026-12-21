import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import type { LiveDirectorFrame, MemoryChapter, MemoryInspectorState, MemoryMoment } from '../../shared/live-director'
import { PATHS } from '../store/paths'
import { HISTORY } from '../store/history'

const L1_WINDOW_MS = 30 * 60 * 1000
const CHAPTER_GAP_MS = 10 * 60 * 1000
const MAX_L1_BRIEF_LINES = 8
const MAX_L2_BRIEF_LINES = 8
const MAX_L3_BRIEF_LINES = 4

function dateKey(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function hhmm(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}

function memoryDir(): string {
  const dir = join(PATHS.TMP, '..', 'live-memory')
  mkdirSync(dir, { recursive: true })
  return dir
}

function loadDayMoments(day: string): MemoryMoment[] {
  const file = join(memoryDir(), `${day}.jsonl`)
  if (!existsSync(file)) return []
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as MemoryMoment)
  } catch {
    return []
  }
}

function buildChapters(moments: MemoryMoment[]): MemoryChapter[] {
  if (moments.length === 0) return []
  const chapters: MemoryChapter[] = []
  let cur: MemoryChapter | null = null

  for (const m of moments) {
    const sameApp = cur && cur.appName === m.appName && m.ts - cur.endTs <= CHAPTER_GAP_MS
    if (sameApp && cur) {
      cur.endTs = m.ts
      cur.count++
      if (m.framePath && existsSync(m.framePath)) cur.repFramePath = m.framePath
      if (m.note && !cur.notes.includes(m.note) && cur.notes.length < 3) cur.notes.push(m.note)
    } else {
      cur = {
        startTs: m.ts,
        endTs: m.ts,
        appName: m.appName,
        count: 1,
        repFramePath: m.framePath && existsSync(m.framePath) ? m.framePath : undefined,
        notes: m.note ? [m.note] : []
      }
      chapters.push(cur)
    }
  }
  return chapters
}

export class MemoryPyramid {
  private todayKey = dateKey(Date.now())
  private todayMoments: MemoryMoment[] = []
  private yesterdayLines: string[] = []

  private loaded = false

  reload(): void {
    this.loaded = true
    this.todayKey = dateKey(Date.now())
    this.todayMoments = loadDayMoments(this.todayKey)
    this.yesterdayLines = this.loadYesterdayRecap()
  }

  private ensureLoaded(): void {
    const nowDay = dateKey(Date.now())
    if (!this.loaded || nowDay !== this.todayKey) this.reload()
  }

  recordFrame(frame: LiveDirectorFrame, note?: string): void {
    this.ensureLoaded()
    const nowDay = dateKey(frame.ts)

    const last = this.todayMoments[this.todayMoments.length - 1]
    if (
      last &&
      last.appName === frame.appName &&
      frame.ts - last.ts < 8000 &&
      !note &&
      frame.deltaPct < 12
    ) {
      return
    }

    const moment: MemoryMoment = {
      id: frame.id,
      ts: frame.ts,
      appName: frame.appName,
      framePath: frame.path,
      deltaPct: frame.deltaPct,
      note
    }
    this.todayMoments.push(moment)
    this.persistMoment(nowDay, moment)
  }

  recordNote(appName: string, note: string, framePath?: string): void {
    this.ensureLoaded()
    const ts = Date.now()
    const nowDay = dateKey(ts)
    const moment: MemoryMoment = {
      id: `note-${ts}-${Math.random().toString(36).slice(2, 6)}`,
      ts,
      appName: appName || 'Desktop',
      framePath,
      deltaPct: 0,
      note: note.slice(0, 140)
    }
    this.todayMoments.push(moment)
    this.persistMoment(nowDay, moment)
  }

  recall(opts: { query?: string; minutesAgo?: number; day?: 'today' | 'yesterday' }): {
    matches: MemoryMoment[]
    summary: string
    bestFramePath?: string
  } {
    this.ensureLoaded()
    const previous = opts.day === 'today' ? [] : this.loadPreviousDayMoments()
    const pool = opts.day === 'yesterday' ? previous : [...previous, ...this.todayMoments]

    if (pool.length === 0) {
      return { matches: [], summary: 'No recorded moments yet.' }
    }

    let ranked = [...pool]
    if (typeof opts.minutesAgo === 'number' && opts.minutesAgo >= 0) {
      const targetTs = Date.now() - opts.minutesAgo * 60_000
      ranked.sort((a, b) => Math.abs(a.ts - targetTs) - Math.abs(b.ts - targetTs))
      ranked = ranked.slice(0, 4)
    } else if (opts.query && opts.query.trim()) {
      const terms = opts.query
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 2)
      ranked = ranked
        .map((m) => {
          const hay = `${m.appName} ${m.note ?? ''}`.toLowerCase()
          const hits = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0)
          return { m, hits }
        })
        .filter((x) => x.hits > 0)
        .sort((a, b) => b.hits - a.hits || b.m.ts - a.m.ts)
        .slice(0, 4)
        .map((x) => x.m)
    } else {
      ranked = ranked.slice(-4).reverse()
    }

    const bestFrame = ranked.find((m) => m.framePath && existsSync(m.framePath))?.framePath
    const summary =
      ranked.length === 0
        ? `No matching moments found for "${opts.query ?? ''}".`
        : ranked
            .map((m) => `[${hhmm(m.ts)} · ${m.appName}]${m.note ? ` ${m.note}` : ''}`)
            .join('\n')

    return { matches: ranked, summary, bestFramePath: bestFrame }
  }

  buildContextBrief(): string {
    const state = this.getInspectorState()
    const parts: string[] = []
    if (state.l3Yesterday.length > 0) {
      parts.push(`YESTERDAY / RECENT HISTORY:\n${state.l3Yesterday.map((l) => `- ${l}`).join('\n')}`)
    }
    if (state.l2TodayChapters.length > 0) {
      parts.push(
        `TODAY'S ARC:\n${state.l2TodayChapters
          .slice(-MAX_L2_BRIEF_LINES)
          .map(
            (c) =>
              `- ${hhmm(c.startTs)}-${hhmm(c.endTs)} ${c.appName} (${c.count} snaps${c.notes.length ? `: ${c.notes.join('; ')}` : ''})`
          )
          .join('\n')}`
      )
    }
    if (state.l1Recent.length > 0) {
      parts.push(
        `LAST 30 MIN (DENSE):\n${state.l1Recent
          .slice(-MAX_L1_BRIEF_LINES)
          .map((m) => `- ${hhmm(m.ts)} ${m.appName}${m.note ? `: ${m.note}` : ''}`)
          .join('\n')}`
      )
    }
    return parts.join('\n\n')
  }

  getInspectorState(): MemoryInspectorState {
    this.ensureLoaded()
    const now = Date.now()
    const l1Cutoff = now - L1_WINDOW_MS
    const l1Recent = this.todayMoments.filter((m) => m.ts >= l1Cutoff).slice(-12)
    const l2TodayChapters = buildChapters(this.todayMoments)
    const brief = this.buildContextBriefRaw(l1Recent, l2TodayChapters)
    return {
      l1Recent,
      l2TodayChapters,
      l3Yesterday: this.yesterdayLines,
      injectedBrief: brief,
      estimatedTokens: estimateTokens(brief),
      totalTodayMoments: this.todayMoments.length
    }
  }

  private buildContextBriefRaw(l1Recent: MemoryMoment[], l2Chapters: MemoryChapter[]): string {
    const parts: string[] = []
    if (this.yesterdayLines.length > 0) {
      parts.push(`YESTERDAY:\n${this.yesterdayLines.map((l) => `- ${l}`).join('\n')}`)
    }
    if (l2Chapters.length > 0) {
      parts.push(
        `TODAY:\n${l2Chapters
          .slice(-MAX_L2_BRIEF_LINES)
          .map(
            (c) =>
              `- ${hhmm(c.startTs)}-${hhmm(c.endTs)} ${c.appName}${c.notes.length ? `: ${c.notes.join('; ')}` : ''}`
          )
          .join('\n')}`
      )
    }
    if (l1Recent.length > 0) {
      parts.push(
        `LAST 30M:\n${l1Recent
          .slice(-MAX_L1_BRIEF_LINES)
          .map((m) => `- ${hhmm(m.ts)} ${m.appName}${m.note ? `: ${m.note}` : ''}`)
          .join('\n')}`
      )
    }
    return parts.join('\n\n')
  }

  private persistMoment(day: string, moment: MemoryMoment): void {
    try {
      appendFileSync(join(memoryDir(), `${day}.jsonl`), `${JSON.stringify(moment)}\n`, 'utf8')
    } catch {
      /* best effort */
    }
  }

  private loadPreviousDayMoments(): MemoryMoment[] {
    try {
      const files = readdirSync(memoryDir())
        .filter((f) => f.endsWith('.jsonl') && f !== `${this.todayKey}.jsonl`)
        .sort()
      const prev = files[files.length - 1]
      if (!prev) return []
      return loadDayMoments(prev.replace(/\.jsonl$/, ''))
    } catch {
      return []
    }
  }

  private loadYesterdayRecap(): string[] {
    const prevMoments = this.loadPreviousDayMoments()
    if (prevMoments.length > 0) {
      const chapters = buildChapters(prevMoments).slice(-MAX_L3_BRIEF_LINES)
      return chapters.map(
        (c) =>
          `${hhmm(c.startTs)}-${hhmm(c.endTs)} ${c.appName}${c.notes.length ? `: ${c.notes.join('; ')}` : ''}`
      )
    }
    // Day-1 bootstrap: pull the last few MightyMouse history items so L3 is immediately useful.
    try {
      const recent = HISTORY.readRecent(12)
        .filter((r) => r.instruction || r.result || r.selection_preview)
        .slice(0, MAX_L3_BRIEF_LINES)
      return recent.map((r) => {
        const snippet = (r.instruction || r.result || r.selection_preview || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 72)
        return `${r.mode || 'Activity'}: ${snippet}`
      })
    } catch {
      return []
    }
  }
}
