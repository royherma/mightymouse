import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'fs'
import { homedir } from 'os'
import { basename, extname, join } from 'path'
import type { SubprojectInfo } from '../../shared/types'
import { PATHS } from './paths'

const ALLOWED = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ico', '.svg'])

const WALK_SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'social',
  'coverage',
  '.next',
  'DerivedData',
  'Pods',
  'vendor',
  'venv',
  '__pycache__',
  'runs',
  'chrome-real.local',
  'chrome-profile.local'
])

const MAX_DEPTH = 5
const MAX_DIRS = 1500
const ICON_WORD = /(^|[^a-z])(favicon|apple-touch-icon|app-?icon|icon|logo)([^a-z]|$)/
const VARIANT_WORD = /(white|black|dark|light|mono|outline|wordmark|text|banner|og|social|on-|background)/
const NOISE_DIR =
  /(^|\/)(docs?|diagrams?|screenshots?|thumbs?|stories|references|marketing|tweets?[^/]*|ideation|concepts?|examples?|tests?|fixtures?|registry|ai-report|work|refs?|shots|sets)(\/|$)/

function isImageFile(abs: string): boolean {
  return ALLOWED.has(extname(abs).toLowerCase())
}

function scoreImage(rel: string, slug: string): number {
  const file = basename(rel).toLowerCase()
  const stem = file.slice(0, file.length - extname(file).length)
  const iconWord = ICON_WORD.exec(stem)?.[2]
  const compact = stem.replace(/[^a-z0-9]/g, '')
  const named = slug.length >= 3 && compact.includes(slug)
  const bareName = named && compact.length <= slug.length + 6
  if (!iconWord && !bareName) return -Infinity
  let score = named ? 20 : 0
  if (iconWord === 'apple-touch-icon' || iconWord === 'app-icon' || iconWord === 'appicon') score += 30
  else if (iconWord === 'icon') score += 28
  else if (iconWord === 'favicon') score += 25
  else if (iconWord === 'logo') score += 20
  const rest = stem.replace(slug, '').replace(iconWord ?? '', '').replace(/[^a-z]/g, '')
  if (!named && rest.length > 3) return -Infinity
  if (rest === '') score += 10
  const size = Number(/(\d{2,4})/.exec(stem)?.[1] ?? 0)
  if (size >= 256 && size <= 512) score += 10
  else if (size >= 128 && size < 256) score += 7
  else if (size > 0 && size < 48) score -= 10
  if (VARIANT_WORD.test(rest)) score -= 15
  if (NOISE_DIR.test(rel.slice(0, -file.length))) return -Infinity
  if (extname(file) !== '.ico') score += 5
  return score - 8 * rel.split('/').length
}

function bestImage(root: string, slug: string): string | null {
  let best: { abs: string; score: number } | null = null
  let dirs = 0
  const queue: Array<{ dir: string; rel: string; depth: number }> = [{ dir: root, rel: '', depth: 0 }]
  while (queue.length > 0 && dirs < MAX_DIRS) {
    const { dir, rel, depth } = queue.shift()!
    dirs += 1
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      const childRel = rel ? `${rel}/${ent.name}` : ent.name
      if (ent.isDirectory()) {
        if (depth < MAX_DEPTH && !ent.name.startsWith('.') && !WALK_SKIP.has(ent.name)) {
          queue.push({ dir: join(dir, ent.name), rel: childRel, depth: depth + 1 })
        }
        continue
      }
      if (!ent.isFile() || !isImageFile(ent.name)) continue
      const score = scoreImage(childRel, slug)
      if (score > (best?.score ?? -Infinity)) best = { abs: join(dir, ent.name), score }
    }
  }
  return best?.abs ?? null
}

function slugVariants(name: string): string[] {
  const raw = name.trim()
  if (raw === '') return []
  const lower = raw.toLowerCase()
  const dashed = lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const compact = lower.replace(/[^a-z0-9]/g, '')
  const titled = raw
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('-')
  const pascal = raw
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('')
  return [...new Set([raw, lower, dashed, compact, titled, pascal])]
}

export function guessRepoFolder(projectName: string): string | null {
  const home = homedir()
  const roots = [
    join(home, 'Desktop/Development/side-projects'),
    join(home, 'Desktop/Development'),
    join(home, 'Development/side-projects'),
    join(home, 'Development')
  ]
  for (const v of slugVariants(projectName)) {
    for (const root of roots) {
      const p = join(root, v)
      if (existsSync(p) && statSync(p).isDirectory()) return p
    }
  }
  return null
}

export function resolveProjectRepoFolder(project: {
  name: string
  repoFolder?: string
}): string | null {
  if (project.repoFolder && existsSync(project.repoFolder)) return project.repoFolder
  return guessRepoFolder(project.name)
}

function projectSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function discoverProjectImage(repoFolder: string, projectName?: string): string | null {
  if (!existsSync(repoFolder)) return null
  return bestImage(repoFolder, projectSlug(projectName ?? basename(repoFolder)))
}

export function removeProjectImageFiles(projectId: string): void {
  if (!existsSync(PATHS.MIGHTY_PROJECT_IMAGES)) return
  for (const name of readdirSync(PATHS.MIGHTY_PROJECT_IMAGES)) {
    if (name.startsWith(`${projectId}.`)) {
      try {
        unlinkSync(join(PATHS.MIGHTY_PROJECT_IMAGES, name))
      } catch {
        // Best-effort cleanup.
      }
    }
  }
}

export function copyProjectImage(projectId: string, sourcePath: string): string | null {
  const ext = extname(sourcePath).toLowerCase()
  if (!ALLOWED.has(ext)) return null
  mkdirSync(PATHS.MIGHTY_PROJECT_IMAGES, { recursive: true })
  removeProjectImageFiles(projectId)
  const dest = join(PATHS.MIGHTY_PROJECT_IMAGES, `${projectId}${ext}`)
  copyFileSync(sourcePath, dest)
  return dest
}

const SUBPROJECT_CACHE_MS = 60_000
const subprojectCache = new Map<string, { at: number; items: SubprojectInfo[] }>()

export function clearSubprojectCache(projectId?: string): void {
  if (!projectId) {
    subprojectCache.clear()
    return
  }
  const prefix = `${projectId}:`
  for (const key of subprojectCache.keys()) {
    if (key.startsWith(prefix)) subprojectCache.delete(key)
  }
}

function cachedProjectImage(cacheId: string): string | undefined {
  if (!existsSync(PATHS.MIGHTY_PROJECT_IMAGES)) return undefined
  const prefix = `${cacheId}.`
  for (const name of readdirSync(PATHS.MIGHTY_PROJECT_IMAGES)) {
    if (name.startsWith(prefix)) return join(PATHS.MIGHTY_PROJECT_IMAGES, name)
  }
  return undefined
}

export function discoverSubprojects(projectId: string, repoFolder: string): SubprojectInfo[] {
  if (!existsSync(repoFolder)) return []
  const key = `${projectId}:${repoFolder}`
  const hit = subprojectCache.get(key)
  if (hit && Date.now() - hit.at < SUBPROJECT_CACHE_MS) return hit.items
  let entries
  try {
    entries = readdirSync(repoFolder, { withFileTypes: true })
  } catch {
    return []
  }
  const items: SubprojectInfo[] = []
  for (const ent of entries) {
    if (!ent.isDirectory()) continue
    if (ent.name.startsWith('.') || WALK_SKIP.has(ent.name)) continue
    const folder = join(repoFolder, ent.name)
    const slug = projectSlug(ent.name) || ent.name.toLowerCase().replace(/[^a-z0-9_-]/g, '')
    const cacheId = `sub-${projectId}-${slug}`
    let imagePath = cachedProjectImage(cacheId)
    if (!imagePath) {
      const found = discoverProjectImage(folder, ent.name)
      if (found) imagePath = copyProjectImage(cacheId, found) ?? undefined
    }
    items.push({ name: ent.name, folder, imagePath })
  }
  subprojectCache.set(key, { at: Date.now(), items })
  return items
}
