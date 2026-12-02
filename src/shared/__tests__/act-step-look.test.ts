import { describe, it, expect } from 'vitest'
import { looksAtScreen } from '../act-step-label'
import { RUN_EVENT, type RunEvent } from '../types'

const tool = (name: string, input: unknown = {}): RunEvent => ({ kind: RUN_EVENT.tool_start, id: 't1', name, input }) as RunEvent

describe('looksAtScreen', () => {
  it.each([
    tool('Bash', { command: 'screencapture -x /tmp/s.png' }),
    tool('Bash', { command: '~/bin/mm-shot --window' }),
    tool('mcp__computer__screenshot'),
    tool('mcp__mightymouse-code__take_Screenshot')
  ])('flashes for %j', (event) => {
    expect(looksAtScreen(event)).toBe(true)
  })

  it.each([
    tool('Bash', { command: 'ls screenshots/' }),
    tool('Bash', {}),
    tool('Read', { file_path: '/tmp/screenshot.png' }),
    tool('mcp__screenshot-server__click')
  ])('does not flash for %j', (event) => {
    expect(looksAtScreen(event)).toBe(false)
  })

  it('ignores anything that is not a tool starting', () => {
    expect(looksAtScreen({ kind: RUN_EVENT.text, text: 'screenshot' } as unknown as RunEvent)).toBe(false)
  })
})
