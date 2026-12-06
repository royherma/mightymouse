import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(__dirname, '../../..')
const HOOK = readFileSync(join(ROOT, '.githooks/pre-push'), 'utf8')
const OPEN = "node --input-type=module -e '\n"
const CLOSE = "\n' \"$(cat)\""
const SCRIPT = HOOK.slice(HOOK.indexOf(OPEN) + OPEN.length, HOOK.indexOf(CLOSE))
const ZERO = '0'.repeat(40)

const GOOD_TSX = 'export function A(): JSX.Element {\n  return <div className="a">ok</div>\n}\n'
const BROKEN_TSX = 'export function A(): JSX.Element {\n  return <div className="a">ok</div>\n\n'
const GOOD_TS = 'export const n: number = 1\nexport function f(x: number): number {\n  return x + n\n}\n'
const BROKEN_TS = 'export const n: number = 1\nexport function f(x: number): number {\n  if (x\n    return x + n\n}\n'

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com'
}

let repo = ''
const git = (...a: string[]): string => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim()
const write = (f: string, body: string): void => writeFileSync(join(repo, f), body)
const commit = (msg: string): string => {
  git('add', '-A')
  git('commit', '-q', '--allow-empty', '-m', msg)
  return git('rev-parse', 'HEAD')
}
const check = (...lines: string[]): { code: number | null; err: string } => {
  const r = spawnSync('node', ['--input-type=module', '-e', SCRIPT, lines.join('\n')], { cwd: repo, env, encoding: 'utf8' })
  return { code: r.status, err: r.stderr }
}
const push = (local: string, remote: string): string => `refs/heads/dev ${local} refs/heads/dev ${remote}`

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'mm-prepush-'))
  git('init', '-q', '-b', 'dev')
  symlinkSync(join(ROOT, 'node_modules'), join(repo, 'node_modules'))
  write('.gitignore', 'node_modules\n')
})

afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('pre-push syntax check', () => {
  it('finds the script inside the hook', () => {
    expect(SCRIPT).toContain('transpileModule')
  })

  it('refuses a pushed .tsx that does not parse and names file:line', () => {
    const base = commit('base')
    write('a.tsx', BROKEN_TSX)
    const head = commit('broken tsx')
    const r = check(push(head, base))
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/a\.tsx:\d+ /)
    expect(r.err).toContain('syntax error(s) in the commits being pushed')
  })

  it('passes a push whose .ts/.tsx all parse', () => {
    const base = commit('base')
    write('a.tsx', GOOD_TSX)
    write('b.ts', GOOD_TS)
    const head = commit('good')
    expect(check(push(head, base))).toEqual({ code: 0, err: '' })
  })

  it('refuses a broken .ts, not only .tsx', () => {
    const base = commit('base')
    write('b.ts', BROKEN_TS)
    const head = commit('broken ts')
    const r = check(push(head, base))
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/b\.ts:\d+ /)
    write('b.ts', GOOD_TS)
    commit('fix b')
  })

  it('reads the pushed commit, not a broken file another agent left in the working tree', () => {
    const base = commit('base')
    write('w.tsx', GOOD_TSX)
    const head = commit('good')
    write('w.tsx', BROKEN_TSX)
    expect(check(push(head, base)).code).toBe(0)
    write('w.tsx', GOOD_TSX)
  })

  it('still refuses a broken commit when the working tree copy was fixed after', () => {
    const base = commit('base')
    write('a.tsx', BROKEN_TSX)
    const head = commit('broken')
    write('a.tsx', GOOD_TSX)
    expect(check(push(head, base)).code).toBe(1)
    commit('fix a')
  })

  it('ignores a branch delete', () => {
    const base = commit('base')
    write('a.tsx', BROKEN_TSX)
    const head = commit('broken')
    expect(check(`(delete) ${ZERO} refs/heads/old ${head}`).code).toBe(0)
    expect(check(push(head, base)).code).toBe(1)
    write('a.tsx', GOOD_TSX)
    commit('fix a')
  })

  it('on a new branch checks only what is new since origin/dev', () => {
    write('old.ts', BROKEN_TS)
    const dev = commit('broken file already on dev')
    git('update-ref', 'refs/remotes/origin/dev', dev)
    write('c.ts', GOOD_TS)
    const clean = commit('clean new work')
    expect(check(`refs/heads/feat ${clean} refs/heads/feat ${ZERO}`).code).toBe(0)
    write('d.tsx', BROKEN_TSX)
    const broken = commit('broken new work')
    const r = check(`refs/heads/feat ${broken} refs/heads/feat ${ZERO}`)
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/d\.tsx:/)
    expect(r.err).not.toMatch(/old\.ts:/)
    unlinkSync(join(repo, 'old.ts'))
    write('d.tsx', GOOD_TSX)
    commit('clean up')
  })

  it('ignores deleted files, .d.ts files and non-TypeScript files', () => {
    write('gone.ts', GOOD_TS)
    const base = commit('base')
    unlinkSync(join(repo, 'gone.ts'))
    write('types.d.ts', 'declare const x: \n')
    write('notes.md', 'function ( {\n')
    write('tool.js', 'function ( {\n')
    const head = commit('non-ts junk')
    expect(check(push(head, base)).code).toBe(0)
  })

  it('refuses a file that was renamed and broken in the same push', () => {
    write('long.ts', Array.from({ length: 12 }, (_, i) => `export const v${i}: number = ${i}\n`).join(''))
    const base = commit('base')
    renameSync(join(repo, 'long.ts'), join(repo, 'moved.ts'))
    write('moved.ts', readFileSync(join(repo, 'moved.ts'), 'utf8') + 'export function g( {\n')
    const head = commit('rename and break')
    expect(git('diff', '--name-status', base, head)).toMatch(/^R\d+\tlong\.ts\tmoved\.ts$/m)
    const r = check(push(head, base))
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/moved\.ts:/)
  })
})
