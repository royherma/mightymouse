import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { homedir } from 'os'
import { basename, extname, join } from 'path'
import type { RoleAtlasEntry } from '../../shared/roles'
import { MIGHTY } from '../store/mighty'
import { discoverProjectImage } from '../store/project-image'

const MAX_ATLAS_ENTRIES = 24
const MAX_ATLAS_PROMPT_CHARS = 4800
const MAX_ICON_BYTES = 64 * 1024
const COLOR_BUCKET_COUNT = 6
const SCAN_ROOTS = [
  join(homedir(), 'Desktop', 'Development'),
  join(homedir(), 'Desktop', 'Development', 'side-projects')
]

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml'
}

function colorIndexFor(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return hash % COLOR_BUCKET_COUNT
}

function fileToDataUrl(filePath: string | undefined): string | undefined {
  if (!filePath || !existsSync(filePath)) return undefined
  try {
    const st = statSync(filePath)
    if (!st.isFile() || st.size > MAX_ICON_BYTES) return undefined
    const mime = MIME_BY_EXT[extname(filePath).toLowerCase()]
    if (!mime) return undefined
    const b64 = readFileSync(filePath).toString('base64')
    return `data:${mime};base64,${b64}`
  } catch {
    return undefined
  }
}

interface CachedEntry {
  stamp: number
  entry: RoleAtlasEntry
}

const cache = new Map<string, CachedEntry>()

function mtimeOf(filePath: string): number {
  try {
    return statSync(filePath).mtimeMs
  } catch {
    return 0
  }
}

function readBranch(repoPath: string): string {
  try {
    const raw = readFileSync(join(repoPath, '.git', 'HEAD'), 'utf8').trim()
    if (raw.startsWith('ref: ')) return raw.slice('ref: '.length).replace(/^refs\/heads\//, '')
    return raw.slice(0, 7)
  } catch {
    return ''
  }
}

function readRecentCommits(repoPath: string): string[] {
  try {
    const raw = readFileSync(join(repoPath, '.git', 'logs', 'HEAD'), 'utf8')
    const lines = raw.trim().split('\n').slice(-12).reverse()
    const out: string[] = []
    for (const line of lines) {
      const tab = line.indexOf('\t')
      if (tab === -1) continue
      const msg = line.slice(tab + 1).trim()
      if (!msg.startsWith('commit')) continue
      const subject = msg.replace(/^commit(?:\s*\([^)]+\))?:\s*/, '').trim()
      if (subject && !out.includes(subject)) out.push(subject.slice(0, 72))
      if (out.length >= 3) break
    }
    return out
  } catch {
    return []
  }
}

function readStackAndCommands(repoPath: string): { stack: string; commands: string[] } {
  const tags: string[] = []
  const commands: string[] = []
  const pkgPath = join(repoPath, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        scripts?: Record<string, string>
      }
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (deps.electron) tags.push('Electron')
      if (deps.next) tags.push('Next.js')
      else if (deps.react) tags.push('React')
      if (deps.vite) tags.push('Vite')
      if (deps.wrangler || existsSync(join(repoPath, 'wrangler.toml')) || existsSync(join(repoPath, 'wrangler.jsonc'))) {
        tags.push('Cloudflare')
      }
      if (deps['@supabase/supabase-js']) tags.push('Supabase')
      if (deps.typescript) tags.push('TS')
      if (pkg.scripts) {
        for (const key of ['dev', 'build', 'typecheck', 'tc', 'test', 'deploy']) {
          if (pkg.scripts[key]) commands.push(`npm run ${key}`)
        }
      }
    } catch {
      tags.push('Node')
    }
  }
  if (existsSync(join(repoPath, 'Makefile'))) {
    try {
      const mk = readFileSync(join(repoPath, 'Makefile'), 'utf8')
      for (const target of ['tc', 'gate', 'dev', 'build', 'restart', 'deploy']) {
        if (new RegExp(`^${target}:`, 'm').test(mk)) commands.push(`make ${target}`)
      }
    } catch {
      // ignore
    }
  }
  if (existsSync(join(repoPath, 'Package.swift')) || existsSync(join(repoPath, 'ios'))) tags.push('Swift/iOS')
  if (existsSync(join(repoPath, 'pyproject.toml'))) tags.push('Python')
  if (existsSync(join(repoPath, 'Cargo.toml'))) tags.push('Rust')
  return {
    stack: tags.length > 0 ? tags.slice(0, 4).join(' + ') : 'Repo',
    commands: [...new Set(commands)].slice(0, 5)
  }
}

function readSummary(repoPath: string): string {
  for (const file of ['CLAUDE.md', 'AGENTS.md', 'README.md']) {
    const full = join(repoPath, file)
    if (!existsSync(full)) continue
    try {
      const lines = readFileSync(full, 'utf8').slice(0, 2000).split('\n')
      for (const line of lines) {
        const clean = line.replace(/^#+\s*/, '').replace(/^>\s*/, '').replace(/\*\*/g, '').trim()
        if (clean.length >= 20 && !clean.startsWith('<!--') && !clean.startsWith('🛑') && !clean.startsWith('|')) {
          return clean.slice(0, 110)
        }
      }
    } catch {
      // ignore
    }
  }
  return ''
}

function inspectRepo(
  repoPath: string,
  nameOverride?: string,
  imagePath?: string
): RoleAtlasEntry | null {
  if (!existsSync(repoPath)) return null
  const stamp = Math.max(
    mtimeOf(join(repoPath, '.git', 'HEAD')),
    mtimeOf(join(repoPath, '.git', 'logs', 'HEAD')),
    mtimeOf(join(repoPath, 'package.json')),
    mtimeOf(join(repoPath, 'CLAUDE.md'))
  )
  const hit = cache.get(repoPath)
  if (hit && hit.stamp === stamp) return hit.entry

  const name = nameOverride || basename(repoPath)
  const { stack, commands } = readStackAndCommands(repoPath)
  const iconFile =
    (imagePath && existsSync(imagePath) ? imagePath : undefined) ??
    discoverProjectImage(repoPath, name) ??
    undefined
  const entry: RoleAtlasEntry = {
    name,
    path: repoPath,
    branch: readBranch(repoPath),
    stack,
    commands,
    summary: readSummary(repoPath),
    recentCommits: readRecentCommits(repoPath),
    updatedAt: stamp || Date.now(),
    iconDataUrl: fileToDataUrl(iconFile),
    colorIdx: colorIndexFor(name)
  }
  cache.set(repoPath, { stamp, entry })
  return entry
}

function candidateRepos(): Array<{ path: string; name?: string; imagePath?: string; priority: number }> {
  const seen = new Map<string, { path: string; name?: string; imagePath?: string; priority: number }>()
  const add = (repoPath: string, priority: number, name?: string, imagePath?: string): void => {
    if (!repoPath || !existsSync(repoPath)) return
    const prev = seen.get(repoPath)
    if (!prev || priority > prev.priority) {
      seen.set(repoPath, { path: repoPath, name, imagePath: imagePath ?? prev?.imagePath, priority })
    }
  }

  for (const p of MIGHTY.listProjects()) {
    if (p.repoFolder && existsSync(p.repoFolder)) add(p.repoFolder, 3, p.name, p.imagePath)
  }
  for (const root of SCAN_ROOTS) {
    if (!existsSync(root)) continue
    try {
      for (const dirent of readdirSync(root, { withFileTypes: true })) {
        if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue
        const full = join(root, dirent.name)
        if (existsSync(join(full, '.git')) || existsSync(join(full, 'package.json'))) {
          add(full, 1, dirent.name)
        }
      }
    } catch {
      // ignore unreadable root
    }
  }

  return [...seen.values()]
}

export function buildProjectAtlas(forceRefresh = false): RoleAtlasEntry[] {
  if (forceRefresh) cache.clear()
  const entries: Array<{ entry: RoleAtlasEntry; priority: number }> = []
  for (const cand of candidateRepos()) {
    const entry = inspectRepo(cand.path, cand.name, cand.imagePath)
    if (entry) entries.push({ entry, priority: cand.priority })
  }
  entries.sort((a, b) => b.priority - a.priority || b.entry.updatedAt - a.entry.updatedAt)
  return entries.slice(0, MAX_ATLAS_ENTRIES).map((x) => x.entry)
}

export function detectProjectFromPrompt(
  prompt: string,
  atlas: RoleAtlasEntry[]
): RoleAtlasEntry | undefined {
  const lower = prompt.toLowerCase()
  const sorted = [...atlas].sort((a, b) => b.name.length - a.name.length)
  for (const entry of sorted) {
    const nameLower = entry.name.toLowerCase()
    if (nameLower.length < 3) continue
    const normalized = nameLower.replace(/[-_]+/g, ' ')
    const compact = nameLower.replace(/[-_\s]+/g, '')
    if (lower.includes(nameLower) || lower.includes(normalized) || (compact.length >= 5 && lower.replace(/\s+/g, '').includes(compact))) {
      return entry
    }
  }
  if (lower.includes('mightymouse') || lower.includes('mighty mouse')) {
    return atlas.find((e) => e.name.toLowerCase() === 'showandtell')
  }
  return undefined
}

export function formatAtlasForPrompt(entries: RoleAtlasEntry[]): string {
  if (entries.length === 0) return ''
  const lines = ['PROJECT ATLAS (live index of local repos - use these exact paths instead of searching):']
  let total = lines[0].length
  for (const e of entries) {
    const cmds = e.commands.length ? ` | cmds: ${e.commands.join(', ')}` : ''
    const branch = e.branch ? ` [${e.branch}]` : ''
    const commits = e.recentCommits.length ? ` | recent: ${e.recentCommits[0]}` : ''
    const line = `- ${e.name}${branch} (${e.stack}) -> ${e.path}${cmds}${commits}`
    if (total + line.length + 1 > MAX_ATLAS_PROMPT_CHARS) break
    lines.push(line)
    total += line.length + 1
  }
  return lines.join('\n')
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', '.vite', 'coverage'])

function listCompactTree(repoPath: string): string {
  try {
    const top = readdirSync(repoPath, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.') && !SKIP_DIRS.has(d.name))
      .map((d) => (d.isDirectory() ? `${d.name}/` : d.name))
      .slice(0, 22)
    const srcPath = join(repoPath, 'src')
    let srcPart = ''
    if (existsSync(srcPath)) {
      const srcKids = readdirSync(srcPath, { withFileTypes: true })
        .filter((d) => !d.name.startsWith('.') && !SKIP_DIRS.has(d.name))
        .map((d) => (d.isDirectory() ? `src/${d.name}/` : `src/${d.name}`))
        .slice(0, 14)
      if (srcKids.length > 0) srcPart = `\nsrc layout: ${srcKids.join(', ')}`
    }
    return `Layout: ${top.join(', ')}${srcPart}`
  } catch {
    return ''
  }
}

export function buildFocusedRepoContext(entry: RoleAtlasEntry): string {
  const parts: string[] = [
    `TARGET REPO (you are ALREADY inside this cwd): ${entry.name}${entry.branch ? ` [${entry.branch}]` : ''} (${entry.stack}) -> ${entry.path}`
  ]
  if (entry.commands.length > 0) parts.push(`Verify/build commands: ${entry.commands.join(', ')}`)
  if (entry.recentCommits.length > 0) parts.push(`Recent commits: ${entry.recentCommits.join(' | ')}`)
  const tree = listCompactTree(entry.path)
  if (tree) parts.push(tree)
  for (const file of ['CLAUDE.md', 'AGENTS.md']) {
    const full = join(entry.path, file)
    if (!existsSync(full)) continue
    try {
      const snippet = readFileSync(full, 'utf8').trim().slice(0, 850)
      if (snippet) parts.push(`${file} (excerpt):\n${snippet}`)
      break
    } catch {
      // ignore
    }
  }
  return parts.join('\n')
}
