import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let fakeHome = ''
vi.mock('os', async (orig) => ({
  ...(await orig<typeof import('os')>()),
  homedir: () => fakeHome
}))
vi.mock('../paths', () => ({
  PATHS: {
    get CLAUDE_SKILLS() {
      return join(fakeHome, '.claude', 'skills')
    }
  }
}))

const { SKILLS } = await import('../skills')

function writeSkill(dir: string, folder: string, content: string): void {
  const full = join(dir, folder)
  mkdirSync(full, { recursive: true })
  writeFileSync(join(full, 'SKILL.md'), content, 'utf8')
}

function writeCmd(dir: string, filename: string, content: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, filename), content, 'utf8')
}

let projectCwd = ''

beforeEach(() => {
  fakeHome = mkdtempSync(join(tmpdir(), 'mm-skills-home-'))
  projectCwd = mkdtempSync(join(tmpdir(), 'mm-skills-cwd-'))
})

afterEach(() => {
  rmSync(fakeHome, { recursive: true, force: true })
  rmSync(projectCwd, { recursive: true, force: true })
})

describe('SKILLS.list', () => {
  it('discovers skills and commands for claude, preferring project-local over global on case-insensitive collision', () => {
    writeSkill(
      join(projectCwd, '.claude', 'skills'),
      'deploy-dir',
      '---\nname: Deploy\ndescription: "Project deploy"\n---\n# Body'
    )
    writeSkill(
      join(fakeHome, '.claude', 'skills'),
      'deploy-global',
      '---\nname: deploy\ndescription: Global deploy\n---\n'
    )
    writeCmd(
      join(projectCwd, '.claude', 'commands'),
      'quick-fix.md',
      '# Fix the failing test fast\nMore details'
    )
    writeCmd(join(projectCwd, '.claude', 'commands'), 'ignore.txt', 'not markdown')

    const items = SKILLS.list({ harness: 'claude', cwd: projectCwd })
    expect(items).toEqual([
      { name: 'Deploy', description: 'Project deploy' },
      { name: 'quick-fix', description: 'Fix the failing test fast' }
    ])
  })

  it('uses harness-specific directories for antigravity and codex', () => {
    writeSkill(join(fakeHome, '.gemini', 'skills'), 'agy-only', '---\ndescription: Agy skill\n---\n')
    writeCmd(join(fakeHome, '.codex', 'prompts'), 'codex-prompt.md', '---\ndescription: Codex prompt\n---\n')
    writeSkill(join(fakeHome, '.claude', 'skills'), 'claude-only', '---\ndescription: Claude skill\n---\n')

    expect(SKILLS.list({ harness: 'antigravity' })).toEqual([
      { name: 'agy-only', description: 'Agy skill' }
    ])
    expect(SKILLS.list({ harness: 'codex' })).toEqual([
      { name: 'codex-prompt', description: 'Codex prompt' }
    ])
  })

  it('falls back to folder name when frontmatter omits name and skips folders without SKILL.md', () => {
    mkdirSync(join(fakeHome, '.claude', 'skills', '_lib'), { recursive: true })
    writeSkill(join(fakeHome, '.claude', 'skills'), 'plain-skill', 'No frontmatter here')

    expect(SKILLS.list({ harness: 'claude' })).toEqual([{ name: 'plain-skill', description: '' }])
  })
})
