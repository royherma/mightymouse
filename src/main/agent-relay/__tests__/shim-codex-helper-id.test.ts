import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SHIM = join(__dirname, '../../../../npm-shim/mightymouse-code/bin/mightymouse-code.js')
const MAIN = '019a1b2c-3d4e-7f80-9a1b-2c3d4e5f6a7b'
const HELPER = '019affff-0000-7000-8000-123456789abc'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shim-codex-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function rollout(id: string, sessionId: string): string {
  const path = join(dir, `rollout-2026-12-10T12-36-20-${id}.jsonl`)
  writeFileSync(path, JSON.stringify({ type: 'session_meta', payload: { session_id: sessionId, id, base_instructions: 'x'.repeat(5000) } }) + '\n')
  return path
}

function paneSessionId(open: string[]): string {
  const src = readFileSync(SHIM, 'utf8')
  const fn = (name: string): string => {
    const at = src.indexOf(`\nfunction ${name}(`)
    return src.slice(at, src.indexOf('\n}\n', at) + 3)
  }
  writeFileSync(join(dir, 'lsof.txt'), ['p1', ...open.flatMap((path) => ['f23', `n${path}`])].join('\n') + '\n')
  writeFileSync(join(dir, 'lsof'), `#!/bin/sh\ncat '${join(dir, 'lsof.txt')}'\n`)
  chmodSync(join(dir, 'lsof'), 0o755)
  // macOS scans a new script on its first run, which under load outlasts the 2s limit in the shim
  execFileSync(join(dir, 'lsof'))
  const part = join(dir, 'part.mjs')
  writeFileSync(
    part,
    [
      "import { execFileSync } from 'child_process'",
      "import { closeSync, openSync, readSync } from 'fs'",
      "let codexPaneId = ''",
      'let codexPaneCheckedAt = 0',
      'let underCodex = true',
      'const agentPid = () => 1',
      fn('rolloutRootId'),
      fn('codexPaneSessionId'),
      'console.log(codexPaneSessionId())'
    ].join('\n')
  )
  return execFileSync(process.execPath, [part], { env: { PATH: `${dir}:${process.env.PATH}`, TMUX_PANE: '%1' }, encoding: 'utf8' }).trim()
}

describe('the helper tool reports one chat id for a Codex pane that started helper agents', () => {
  it('main and helper files open together give the main chat', () => {
    expect(paneSessionId([rollout(HELPER, MAIN), rollout(MAIN, MAIN)])).toBe(MAIN)
  })

  it('two unrelated chats open give no id', () => {
    expect(paneSessionId([rollout(HELPER, HELPER), rollout(MAIN, MAIN)])).toBe('')
  })

  it('a file that cannot be read falls back to the id in its name', () => {
    expect(paneSessionId([join(dir, `rollout-gone-${MAIN}.jsonl`)])).toBe(MAIN)
  })
})
