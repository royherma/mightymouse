import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mentionCounts } from './mention-counts'

describe('mentionCounts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mentions-'))
  const recent = join(dir, 'recent.jsonl')
  const old = join(dir, 'old.jsonl')
  writeFileSync(recent, 'x'.repeat(50) + ' tg-tools.localhost tg-tools.localhost')
  writeFileSync(old, 'tg-tools.localhost ' + 'y'.repeat(200))

  it('counts every mention inside the tail', async () => {
    const counts = await mentionCounts('tg-tools.localhost', [recent], 100)
    expect(counts.get(recent)).toBe(2)
  })

  it('ignores mentions older than the tail', async () => {
    const counts = await mentionCounts('tg-tools.localhost', [old], 100)
    expect(counts.get(old)).toBe(0)
  })

  it('scores a missing file as zero', async () => {
    const gone = join(dir, 'gone.jsonl')
    expect((await mentionCounts('x', [gone])).get(gone)).toBe(0)
  })
})
