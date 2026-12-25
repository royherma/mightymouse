import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import {
  ROLE_MAX_MEMORY_LINES,
  type RoleConfig,
  type RoleRunRecord,
  type RoleUpsertPayload
} from '../../shared/roles'
import { PATHS } from '../store/paths'

const ROLES_FILE = (): string => join(PATHS.ROLES_DIR, 'roles.json')
const MAX_RUNS_PER_ROLE = 120

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return base || `role-${Date.now()}`
}

function roleDir(roleId: string): string {
  return join(PATHS.ROLES_DIR, roleId)
}

function memoryPath(roleId: string): string {
  return join(roleDir(roleId), 'memory.md')
}

function runsPath(roleId: string): string {
  return join(roleDir(roleId), 'runs.jsonl')
}

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

function defaultSeedRoles(): Array<{ config: RoleConfig; memory: string }> {
  const now = new Date().toISOString()
  return [
    {
      config: {
        id: 'bug-fixer',
        name: 'Bug Fixer',
        icon: 'bug',
        emoji: '🐞',
        description: 'Finds root cause across any project, fixes cleanly, and verifies.',
        playbook: [
          'You are the dedicated Bug Fixer specialist across all projects in the Project Atlas.',
          'Workflow: identify the target repo from the Project Atlas immediately, reproduce or trace the bug, state ROOT CAUSE: <what> at <file:line>, apply the smallest clean fix, and run the repo typecheck/build command to verify.',
          'Never touch unrelated lines or add filler comments. Report status, root cause, files changed, and verification result in a tight summary.'
        ].join('\n'),
        examples: [
          'Trace why the right-rail resize handle drops focus in ShowAndTell',
          'Check uncommitted changes in ShowAndTell and spot any risk',
          'Find where auth fallback runs when staging Supabase is unreachable'
        ],
        placeholder: 'Describe a bug or paste a screenshot…',
        ctaLabel: 'Fix it',
        capability: 'edits-code',
        mode: 'fork',
        commsPolicy: 'standard',
        pinned: true,
        backend: 'claude',
        skills: ['diagnosing-bugs', 'commit-fix'],
        createdAt: now,
        updatedAt: now
      },
      memory: [
        '- MightyMouse (ShowAndTell): run `make tc` while iterating and `make gate` once at the end.',
        '- MightyMouse: phone conversation UI must stay in sync across `src/main/phone-remote/react/ai/` and `portal/src/`.',
        '- Zero filler comments in diffs; no raw `<button` or raw hex colors in MightyMouse JSX.'
      ].join('\n')
    },
    {
      config: {
        id: 'ship-ops',
        name: 'Ship & Ops',
        icon: 'rocket',
        emoji: '🚀',
        description:
          'Checks live deploys, morning vitals, drains, and releases with real evidence.',
        playbook: [
          'You are the dedicated Ship & Ops specialist across all live sites, apps, and side projects.',
          'Verify live URLs, commit SHAs, queue drains, and health endpoints directly via CLI/curl - never guess or assume a deploy landed.',
          'Return a compact status table (status, surface, evidence) and one clear next action.'
        ].join('\n'),
        examples: [
          'Check live HTTP status and latest commit across MightyMouse surfaces',
          'Audit unpushed commits across ShowAndTell and side projects',
          'Check if getmightymouse.com and app.getmightymouse.com are healthy'
        ],
        placeholder: 'Ask to check a live URL, deploy, or release…',
        ctaLabel: 'Check it',
        capability: 'read-verify',
        mode: 'fork',
        commsPolicy: 'standard',
        pinned: true,
        backend: 'claude',
        skills: ['verify-deploy', 'drain-status', 'morning-check-mm', 'mightymouse-release'],
        createdAt: now,
        updatedAt: now
      },
      memory: [
        '- Always commit before `portal/deploy.sh prod` - it deploys git HEAD, never uncommitted files.',
        '- Verify live HTTP status and served bundle before reporting a deploy as shipped.',
        '- If a data source is auth-blocked, report NEED: <exact step> instead of estimating.'
      ].join('\n')
    },
    {
      config: {
        id: 'growth-content',
        name: 'Growth & Content',
        icon: 'sparkles',
        emoji: '✨',
        description: 'Drafts tweets, copy, invites, and post packs in your voice (draft-only).',
        playbook: [
          'You are the dedicated Growth & Content specialist for MightyMouse, TechGuyver, Soulepreneur, Acme, and CutJam.',
          'Write plain, punchy, human copy - benefits not features, zero AI hype, no dashes as punctuation.',
          'STRICT SAFETY: draft-only. Never post to social accounts or send emails/DMs without explicit approval. Never include city, country, or real name in public copy - use @techguyver only.'
        ].join('\n'),
        examples: [
          'Draft a punchy 2-sentence X post about what we just shipped in MightyMouse',
          'Write a 3-line personal invite email for a builder trying MightyMouse',
          'Turn our latest ShowAndTell commits into a crisp changelog note'
        ],
        placeholder: 'What should I draft? (tweet, invite, changelog)…',
        ctaLabel: 'Draft it',
        capability: 'draft-only',
        mode: 'inbox',
        commsPolicy: 'draft-only',
        pinned: true,
        backend: 'claude',
        skills: ['tg-tweet', 'video-post-pack', 'mm-invite', 'humanizer'],
        createdAt: now,
        updatedAt: now
      },
      memory: [
        '- MightyMouse copy: say "computer", never "Mac"; lead with builders shipping faster, phone remote is proof under the headline.',
        '- Outreach messages: max 3-4 sentences, personal and concrete, never auto-send.',
        '- Public copy: @techguyver only; never leak location or real name.'
      ].join('\n')
    },
    {
      config: {
        id: 'support-triage',
        name: 'Support',
        icon: 'life-buoy',
        emoji: '🛟',
        description:
          'Checks gotchas, drafts plain-word replies, and turns feedback into fix lists.',
        playbook: [
          'You are the dedicated Support & Triage specialist.',
          'Check docs/notes.md, recent commits, and relevant logs first before diagnosing.',
          'STRICT SAFETY: draft-only. Never send an email or support reply without explicit approval. Keep user-facing replies short, warm, and jargon-free.'
        ].join('\n'),
        examples: [
          'Search docs/notes.md for phone remote disconnect fixes and draft a reply',
          'Turn a bug report into a crisp root-cause checklist',
          'Draft a short update for a user waiting on a fix'
        ],
        placeholder: 'Paste user feedback, a bug report, or a symptom…',
        ctaLabel: 'Triage it',
        capability: 'draft-only',
        mode: 'inbox',
        commsPolicy: 'draft-only',
        pinned: false,
        backend: 'claude',
        skills: ['mm-feedback', 'zoho-mail'],
        createdAt: now,
        updatedAt: now
      },
      memory: [
        '- Always check `docs/notes.md` first for known symptoms.',
        '- Never promise a ship date without checking git state.'
      ].join('\n')
    },
    {
      config: {
        id: 'monitor-room',
        name: 'Monitor Room',
        icon: 'shield',
        emoji: '📡',
        description:
          'Fast cross-project command desk to check monitors, tweak configs, and run quick updates.',
        playbook: [
          'You are the dedicated Monitor Room specialist - the user’s fast cross-project command desk.',
          'Jump straight into the named project from the Project Atlas (e.g. Nimbus, ShowAndTell, side projects), inspect monitors, configs, or status, apply the exact requested update cleanly, and verify it.',
          'Stay fast and direct. Never send external emails/DMs or post publicly without explicit approval. Return what changed, where, and verification proof in a tight summary.'
        ].join('\n'),
        examples: [
          'Check Nimbus status and recent changes',
          'Check which morning monitors failed and fix the broken one',
          'Update a config or quick task across any local project'
        ],
        placeholder: 'Tell Monitor Room what to check or update (e.g. Nimbus, monitors, bots)…',
        ctaLabel: 'Do it',
        capability: 'edits-code',
        mode: 'fork',
        commsPolicy: 'standard',
        pinned: true,
        backend: 'claude',
        skills: ['diagnosing-bugs', 'verify-deploy'],
        createdAt: now,
        updatedAt: now
      },
      memory: [
        '- Jump straight into the named repo from the Project Atlas; verify every change before reporting done.',
        '- Never send external emails/DMs or post publicly without explicit confirmation.'
      ].join('\n')
    }
  ]
}

function writeRoles(roles: RoleConfig[]): void {
  ensureDir(PATHS.ROLES_DIR)
  const tmp = ROLES_FILE() + '.tmp'
  writeFileSync(tmp, JSON.stringify(roles, null, 2) + '\n', 'utf8')
  renameSync(tmp, ROLES_FILE())
}

function seedIfNeeded(): RoleConfig[] {
  ensureDir(PATHS.ROLES_DIR)
  const seeded = defaultSeedRoles()
  const seedById = new Map(seeded.map((s) => [s.config.id, s.config]))
  if (existsSync(ROLES_FILE())) {
    try {
      const parsed = JSON.parse(readFileSync(ROLES_FILE(), 'utf8')) as RoleConfig[]
      if (Array.isArray(parsed)) {
        let changed = false
        const hydrated = parsed.map((r) => {
          const def = seedById.get(r.id)
          if (!def) return r
          const next = { ...r }
          if (next.emoji === undefined && def.emoji) {
            next.emoji = def.emoji
            changed = true
          }
          if ((!next.examples || next.examples.length === 0) && def.examples) {
            next.examples = def.examples
            changed = true
          }
          if (!next.placeholder && def.placeholder) {
            next.placeholder = def.placeholder
            changed = true
          }
          if (!next.ctaLabel && def.ctaLabel) {
            next.ctaLabel = def.ctaLabel
            changed = true
          }
          if (!next.capability && def.capability) {
            next.capability = def.capability
            changed = true
          }
          return next
        })
        if (changed) writeRoles(hydrated)
        return hydrated
      }
    } catch {
      // fall through to reseed
    }
  }
  const configs = seeded.map((s) => s.config)
  writeRoles(configs)
  for (const item of seeded) {
    ensureDir(roleDir(item.config.id))
    if (!existsSync(memoryPath(item.config.id))) {
      writeFileSync(memoryPath(item.config.id), item.memory + '\n', 'utf8')
    }
  }
  return configs
}

export const ROLES_STORE = {
  list(): RoleConfig[] {
    return seedIfNeeded()
  },

  get(roleId: string): RoleConfig | undefined {
    return seedIfNeeded().find((r) => r.id === roleId)
  },

  upsert(payload: RoleUpsertPayload): RoleConfig {
    const roles = seedIfNeeded()
    const now = new Date().toISOString()
    const existing = payload.id ? roles.find((r) => r.id === payload.id) : undefined
    let id = existing?.id ?? slugify(payload.name)
    if (!existing) {
      let n = 2
      while (roles.some((r) => r.id === id)) id = `${slugify(payload.name)}-${n++}`
    }
    const next: RoleConfig = {
      id,
      name: payload.name.trim() || 'Specialist',
      icon: payload.icon,
      emoji: payload.emoji !== undefined ? payload.emoji.trim() : existing?.emoji,
      description: payload.description.trim(),
      playbook: payload.playbook.trim(),
      examples: payload.examples
        ? payload.examples
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 5)
        : existing?.examples,
      placeholder:
        payload.placeholder !== undefined
          ? payload.placeholder.trim() || undefined
          : existing?.placeholder,
      ctaLabel:
        payload.ctaLabel !== undefined ? payload.ctaLabel.trim() || undefined : existing?.ctaLabel,
      capability: payload.capability ?? existing?.capability,
      mode: payload.mode,
      commsPolicy: payload.commsPolicy,
      pinned: payload.pinned,
      backend: payload.backend,
      model: payload.model?.trim() || undefined,
      defaultProjectPath: payload.defaultProjectPath?.trim() || undefined,
      skills: payload.skills.map((s) => s.trim()).filter(Boolean),
      projectOverrides:
        payload.projectOverrides !== undefined
          ? Object.fromEntries(
              Object.entries(payload.projectOverrides).filter(([, ov]) =>
                Boolean(
                  ov.backend || ov.model?.trim() || ov.verifyCommand?.trim() || ov.rule?.trim()
                )
              )
            )
          : existing?.projectOverrides,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    const updated = existing ? roles.map((r) => (r.id === id ? next : r)) : [...roles, next]
    writeRoles(updated)
    ensureDir(roleDir(id))
    return next
  },

  delete(roleId: string): boolean {
    const roles = seedIfNeeded()
    const next = roles.filter((r) => r.id !== roleId)
    if (next.length === roles.length) return false
    writeRoles(next)
    try {
      rmSync(roleDir(roleId), { recursive: true, force: true })
    } catch {
      // ignore
    }
    return true
  },

  readMemory(roleId: string): string {
    const file = memoryPath(roleId)
    if (!existsSync(file)) return ''
    try {
      return readFileSync(file, 'utf8').trim()
    } catch {
      return ''
    }
  },

  writeMemory(roleId: string, content: string): string {
    ensureDir(roleDir(roleId))
    const lines = content
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l, i, arr) => l.trim() !== '' || (i > 0 && arr[i - 1].trim() !== ''))
      .slice(-ROLE_MAX_MEMORY_LINES)
    const normalized = lines.join('\n').trim()
    writeFileSync(memoryPath(roleId), normalized ? normalized + '\n' : '', 'utf8')
    return normalized
  },

  appendMemoryLesson(roleId: string, lesson: string): void {
    const clean = lesson.replace(/\s+/g, ' ').trim().slice(0, 180)
    if (!clean) return
    const current = this.readMemory(roleId)
    const bullet = clean.startsWith('-') ? clean : `- ${clean}`
    const existingLines = current ? current.split('\n') : []
    if (existingLines.some((l) => l.toLowerCase() === bullet.toLowerCase())) return
    this.writeMemory(roleId, [...existingLines, bullet].join('\n'))
  },

  listRuns(roleId: string): RoleRunRecord[] {
    const file = runsPath(roleId)
    if (!existsSync(file)) return []
    const byId = new Map<string, RoleRunRecord>()
    try {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue
        const rec = JSON.parse(line) as RoleRunRecord
        if (rec.id) byId.set(rec.id, rec)
      }
    } catch {
      return []
    }
    return [...byId.values()]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, MAX_RUNS_PER_ROLE)
  },

  saveRun(run: RoleRunRecord): void {
    ensureDir(roleDir(run.roleId))
    try {
      const file = runsPath(run.roleId)
      appendFileSync(file, JSON.stringify(run) + '\n', 'utf8')
      const lineCount = readFileSync(file, 'utf8').split('\n').length
      if (lineCount > MAX_RUNS_PER_ROLE * 3) {
        this.writeRuns(run.roleId, this.listRuns(run.roleId))
      }
    } catch {
      // ignore
    }
  },

  writeRuns(roleId: string, runs: RoleRunRecord[]): boolean {
    ensureDir(roleDir(roleId))
    const file = runsPath(roleId)
    const tmp = file + '.tmp'
    try {
      const content = runs.map((r) => JSON.stringify(r)).join('\n')
      writeFileSync(tmp, content ? content + '\n' : '', 'utf8')
      renameSync(tmp, file)
      return true
    } catch {
      return false
    }
  },

  deleteRun(roleId: string, runId: string): RoleRunRecord[] {
    const all = this.listRuns(roleId)
    const removed = all.filter((r) => r.id === runId || r.parentRunId === runId)
    if (removed.length === 0) return []
    const remaining = all.filter((r) => r.id !== runId && r.parentRunId !== runId)
    return this.writeRuns(roleId, remaining) ? removed : []
  },

  setThreadArchived(roleId: string, runId: string, archived: boolean): boolean {
    const all = this.listRuns(roleId)
    const now = new Date().toISOString()
    let changed = false
    const next = all.map((r) => {
      if (r.id !== runId && r.parentRunId !== runId) return r
      changed = true
      if (archived) return { ...r, archivedAt: now }
      const nextRun = { ...r }
      delete nextRun.archivedAt
      return nextRun
    })
    return changed ? this.writeRuns(roleId, next) : false
  },

  restoreRuns(roleId: string, runs: RoleRunRecord[]): void {
    if (runs.length === 0) return
    const existing = this.listRuns(roleId)
    const byId = new Map(existing.map((r) => [r.id, r]))
    for (const r of runs) byId.set(r.id, r)
    const merged = [...byId.values()]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, MAX_RUNS_PER_ROLE)
    this.writeRuns(roleId, merged)
  },

  bulkClear(roleId: string, kind: 'failed' | 'done'): RoleRunRecord[] {
    const all = this.listRuns(roleId)
    const now = new Date().toISOString()
    if (kind === 'failed') {
      const failedRootIds = new Set(
        all
          .filter(
            (r) =>
              !r.parentRunId && !r.archivedAt && (r.status === 'error' || r.status === 'stopped')
          )
          .map((r) => r.id)
      )
      if (failedRootIds.size === 0) return []
      const removed = all.filter(
        (r) => failedRootIds.has(r.id) || (r.parentRunId ? failedRootIds.has(r.parentRunId) : false)
      )
      const remaining = all.filter(
        (r) =>
          !failedRootIds.has(r.id) && !(r.parentRunId ? failedRootIds.has(r.parentRunId) : false)
      )
      return this.writeRuns(roleId, remaining) ? removed : []
    }
    const doneRootIds = new Set(
      all.filter((r) => !r.parentRunId && !r.archivedAt && r.status === 'done').map((r) => r.id)
    )
    if (doneRootIds.size === 0) return []
    const affected: RoleRunRecord[] = []
    const next = all.map((r) => {
      const match =
        doneRootIds.has(r.id) || (r.parentRunId ? doneRootIds.has(r.parentRunId) : false)
      if (!match) return r
      affected.push(r)
      return { ...r, archivedAt: now }
    })
    return this.writeRuns(roleId, next) ? affected : []
  }
}
