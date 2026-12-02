import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG } from '../../../shared/config'
import type { MightyProject } from '../../../shared/types'

const HOME = mkdtempSync(join(tmpdir(), 'mm-project-listeners-'))
mkdirSync(join(HOME, CONFIG.APP_NAME, 'mighty', 'workspace'), { recursive: true })

vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os')
  return { ...actual, homedir: () => HOME }
})

afterAll(() => rmSync(HOME, { recursive: true, force: true }))

let MIGHTY: typeof import('../mighty').MIGHTY
let projectsPath: string
const cloudSync = vi.fn()
const phoneResend = vi.fn()

const project = (id: string, created: string): MightyProject => ({ id, name: `project-${id}`, created, updated: created })

describe('every part of the app that listens for project saves hears each one', () => {
  beforeAll(async () => {
    const mod = await import('../mighty')
    MIGHTY = mod.MIGHTY
    projectsPath = (await import('../paths')).PATHS.MIGHTY_PROJECTS
    mod.onProjectsWritten(cloudSync)
    mod.onProjectsWritten(phoneResend)
  })

  beforeEach(() => {
    rmSync(projectsPath, { force: true })
    MIGHTY.upsertProject(project('a', '2026-11-01T00:00:00Z'))
    MIGHTY.upsertProject(project('b', '2026-11-02T00:00:00Z'))
    cloudSync.mockClear()
    phoneResend.mockClear()
  })

  it('a new or renamed project reaches both the cloud sync and the phone', () => {
    MIGHTY.upsertProject({ ...project('a', '2026-11-01T00:00:00Z'), name: 'renamed' })
    expect(cloudSync).toHaveBeenCalledTimes(1)
    expect(phoneResend).toHaveBeenCalledTimes(1)
  })

  it('a reorder reaches both', () => {
    expect(MIGHTY.reorderProjects(['b', 'a'])).toBe(true)
    expect(cloudSync).toHaveBeenCalledTimes(1)
    expect(phoneResend).toHaveBeenCalledTimes(1)
  })

  it('a delete reaches both', () => {
    expect(MIGHTY.deleteProject('b')).toBe(true)
    expect(cloudSync).toHaveBeenCalledTimes(1)
    expect(phoneResend).toHaveBeenCalledTimes(1)
  })
})
