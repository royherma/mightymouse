import { execFileSync } from 'child_process'
import { mkdtempSync, symlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expect, it } from 'vitest'

const CLI = join(__dirname, '../../../../npm-shim/mightymouse-code/bin/cli.js')

it('mm-browser --help prints its help when run through the link npm installs', () => {
  const bin = join(mkdtempSync(join(tmpdir(), 'mm-bin-')), 'mm-browser')
  symlinkSync(CLI, bin)
  expect(execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' })).toContain('Usage:')
  expect(execFileSync(process.execPath, [bin, '--help'], { encoding: 'utf8' })).toContain('Usage:')
})
