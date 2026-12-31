import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { PATHS } from './paths'
import { SkillInfo } from '../../shared/types'

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/
const HEAD_BYTES = 4096
const DESC_MAX = 120

type ScanSource = { dir: string; kind: 'skills' | 'commands' }

function parseField(frontmatter: string, field: string): string {
  const re = new RegExp(`^${field}:\\s*(.+?)\\s*$`, 'm')
  const m = frontmatter.match(re)
  if (!m) return ''
  return m[1].replace(/^['"]|['"]$/g, '').trim()
}

function readHead(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf-8').slice(0, HEAD_BYTES)
  } catch {
    return ''
  }
}

function firstBodyLine(head: string): string {
  const body = head.replace(FRONTMATTER_RE, '')
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim().replace(/^#+\s*/, '')
    if (line) return line.slice(0, DESC_MAX)
  }
  return ''
}

function scanSkillDirs(root: string): SkillInfo[] {
  if (!existsSync(root)) return []
  let entries: string[]
  try {
    entries = readdirSync(root)
  } catch {
    return []
  }
  const out: SkillInfo[] = []
  for (const entry of entries) {
    const dir = join(root, entry)
    try {
      if (!statSync(dir).isDirectory()) continue
    } catch {
      continue
    }
    const skillMd = join(dir, 'SKILL.md')
    if (!existsSync(skillMd)) continue
    const head = readHead(skillMd)
    const fm = head.match(FRONTMATTER_RE)?.[1] ?? ''
    const name = parseField(fm, 'name') || entry
    const description = parseField(fm, 'description')
    out.push({ name, description })
  }
  return out
}

function scanCommandFiles(root: string): SkillInfo[] {
  if (!existsSync(root)) return []
  let entries: string[]
  try {
    entries = readdirSync(root)
  } catch {
    return []
  }
  const out: SkillInfo[] = []
  for (const entry of entries) {
    if (!entry.endsWith('.md')) continue
    const file = join(root, entry)
    try {
      if (!statSync(file).isFile()) continue
    } catch {
      continue
    }
    const head = readHead(file)
    const fm = head.match(FRONTMATTER_RE)?.[1] ?? ''
    const name = parseField(fm, 'name') || entry.slice(0, -3)
    const description = parseField(fm, 'description') || firstBodyLine(head)
    out.push({ name, description })
  }
  return out
}

function sourcesFor(harness: string | undefined, cwd: string | undefined): ScanSource[] {
  const home = homedir()
  const h = (harness ?? 'claude').toLowerCase()
  const out: ScanSource[] = []

  if (cwd) {
    if (h === 'claude') {
      out.push(
        { dir: join(cwd, '.claude', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.claude', 'commands'), kind: 'commands' },
        { dir: join(cwd, '.agents', 'skills'), kind: 'skills' }
      )
    } else if (h === 'antigravity') {
      out.push(
        { dir: join(cwd, '.agents', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.gemini', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.claude', 'skills'), kind: 'skills' }
      )
    } else if (h === 'codex') {
      out.push(
        { dir: join(cwd, '.agents', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.codex', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.claude', 'skills'), kind: 'skills' }
      )
    } else {
      out.push(
        { dir: join(cwd, '.agents', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.claude', 'skills'), kind: 'skills' },
        { dir: join(cwd, '.claude', 'commands'), kind: 'commands' }
      )
    }
  }

  if (h === 'claude') {
    out.push(
      { dir: PATHS.CLAUDE_SKILLS, kind: 'skills' },
      { dir: join(home, '.claude', 'commands'), kind: 'commands' }
    )
  } else if (h === 'antigravity') {
    out.push(
      { dir: join(home, '.agents', 'skills'), kind: 'skills' },
      { dir: join(home, '.gemini', 'skills'), kind: 'skills' }
    )
  } else if (h === 'codex') {
    out.push(
      { dir: join(home, '.codex', 'skills'), kind: 'skills' },
      { dir: join(home, '.agents', 'skills'), kind: 'skills' },
      { dir: join(home, '.codex', 'prompts'), kind: 'commands' }
    )
  } else {
    out.push(
      { dir: join(home, '.agents', 'skills'), kind: 'skills' },
      { dir: PATHS.CLAUDE_SKILLS, kind: 'skills' }
    )
  }

  return out
}

export const SKILLS = {
  list(opts?: { harness?: string; cwd?: string }): SkillInfo[] {
    const seen = new Set<string>()
    const out: SkillInfo[] = []
    for (const src of sourcesFor(opts?.harness, opts?.cwd)) {
      const items = src.kind === 'skills' ? scanSkillDirs(src.dir) : scanCommandFiles(src.dir)
      for (const item of items) {
        const key = item.name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(item)
      }
    }
    out.sort((a, b) => a.name.localeCompare(b.name))
    return out
  }
}
