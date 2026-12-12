import { execFileSync } from 'child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

const SHIM = join(__dirname, '../../../../npm-shim/mightymouse-code/bin/mightymouse-code.js')

function isHelper(program: string, args: string[]): boolean {
  const src = readFileSync(SHIM, 'utf8')
  const fn = (name: string): string => {
    const at = src.indexOf(`\nfunction ${name}(`)
    return src.slice(at, src.indexOf('\n}\n', at) + 3)
  }
  const dir = mkdtempSync(join(tmpdir(), 'shim-agy-'))
  const part = join(dir, 'part.mjs')
  const parent = join(dir, 'parent.cjs')
  writeFileSync(
    part,
    ["import { execFileSync } from 'child_process'", "import { homedir } from 'os'", 'let ancestorList = null', src.match(/\nconst LAUNCHER = .*\n/)?.[0] ?? '', ...['ancestors', 'isAgyPrintRun', 'isUtilitySession'].map(fn), "console.log(isUtilitySession('/Users/x/repo'))"].join('\n')
  )
  writeFileSync(parent, `require('child_process').execFileSync(process.execPath, [${JSON.stringify(part)}], { stdio: 'inherit' })\n`)
  return execFileSync(process.execPath, [parent, ...args], { argv0: program, env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8' }).trim() === 'true'
}

describe('a one-shot agy run gets no row of its own in the sidebar', () => {
  it.each([[['-p', 'name this chat']], [['--model', 'gemini-3', '--print', 'recap']], [['--prompt=recap']]])('agy %j is a helper', (args) => {
    expect(isHelper('agy', args)).toBe(true)
  })

  it.each([[['-i', 'fix the -p flag']], [['--model', 'gemini-3']], [[]]])('agy %j is a session the user sits at', (args) => {
    expect(isHelper('agy', args)).toBe(false)
  })

  it('-p on another agent is not mistaken for agy', () => {
    expect(isHelper('codex', ['-p', 'work', 'agy'])).toBe(false)
  })
})
