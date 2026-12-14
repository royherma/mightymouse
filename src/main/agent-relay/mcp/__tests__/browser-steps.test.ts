import { describe, expect, it } from 'vitest'
import type { AgentStepEvent } from '../../../../shared/types'
import { noteStep, shapeStep, stepResult, trackStep } from '../browser-steps'

const run = async (
  tool: string,
  args: Record<string, unknown>,
  body: () => Promise<{ isError?: boolean; content?: { type: string; text?: string }[] }>
): Promise<AgentStepEvent[]> => {
  const seen: AgentStepEvent[] = []
  await trackStep(tool, args, 'Grok Bot', (e) => seen.push(e), body).catch(() => {})
  return seen
}
const ok = { content: [{ type: 'text', text: 'done' }] }

describe('shapeStep', () => {
  it('words each verb plainly', () => {
    expect(shapeStep('browser_read', {}).label).toBe('Read the page')
    expect(shapeStep('browser_press', { ref: '3' }, { target: 'Add new project' }).label).toBe(
      'Clicked Add new project'
    )
    expect(
      shapeStep('browser_select', { ref: '2', option: 'Telecom' }, { target: 'Industry' }).label
    ).toBe('Picked Telecom in Industry')
    expect(shapeStep('browser_scroll', { direction: 'down' }).label).toBe('Scrolled down')
    expect(shapeStep('browser_key', { key: 'Enter' }).label).toBe('Pressed Enter')
    expect(shapeStep('browser_open', { url: 'https://acme.com/' }).label).toBe('Opened acme.com')
  })

  it('shows typed text, but masks a secret box as dots', () => {
    expect(
      shapeStep('browser_type', { ref: '1', text: 'hello world' }, { target: 'Comment' })
    ).toEqual({
      verb: 'type',
      label: "Typed 'hello world'",
      typed: 'hello world'
    })
    const masked = shapeStep(
      'browser_type',
      { ref: '1', text: 'hunter2hunter2hunter2' },
      { target: 'Password' }
    )
    expect(masked.typed).toBe('••••••••••••')
    expect(JSON.stringify(masked)).not.toContain('hunter')
    expect(
      shapeStep('browser_type', { ref: '1', text: 'abc' }, { target: 'Name', secret: true }).typed
    ).toBe('•••')
  })

  it('falls back to the ref until the target label is known', () => {
    expect(shapeStep('browser_press', { ref: '7' }).label).toBe('Clicked control 7')
  })
})

describe('stepResult', () => {
  it('keeps only the first line of an error', () => {
    expect(
      stepResult({
        isError: true,
        content: [{ type: 'text', text: 'Could not click "Go".\nmore detail' }]
      })
    ).toEqual({
      ok: false,
      error: 'Could not click "Go".'
    })
    expect(stepResult(ok)).toEqual({ ok: true })
    expect(stepResult(null, new Error('boom'))).toEqual({ ok: false, error: 'boom' })
  })
})

describe('trackStep', () => {
  it('attaches the result to the same step id, once', async () => {
    const seen = await run('browser_press', { ref: '3', sessionId: 's1' }, async () => ({
      isError: true,
      content: [{ type: 'text', text: 'Nothing numbered 3.' }]
    }))
    const done = seen.filter((e) => e.ok !== undefined)
    expect(done).toHaveLength(1)
    expect(new Set(seen.map((e) => e.id)).size).toBe(1)
    expect(done[0]).toMatchObject({
      bot: 'Grok Bot',
      sessionId: 's1',
      verb: 'click',
      ok: false,
      error: 'Nothing numbered 3.'
    })
  })

  it('refines the label when the handler learns the target', async () => {
    const seen = await run('browser_press', { ref: '3' }, async () => {
      noteStep({ target: 'Apply' })
      return ok
    })
    expect(seen.map((e) => e.label)).toEqual([
      'Clicked control 3',
      'Clicked Apply',
      'Clicked Apply'
    ])
    expect(seen.at(-1)?.ok).toBe(true)
  })

  it('keeps two overlapping calls apart', async () => {
    const seen: AgentStepEvent[] = []
    const emit = (e: AgentStepEvent): number => seen.push(e)
    await Promise.all([
      trackStep('browser_press', { ref: '1' }, 'A', emit, async () => {
        await new Promise((r) => setTimeout(r, 5))
        noteStep({ target: 'First' })
        return ok
      }),
      trackStep('browser_press', { ref: '2' }, 'B', emit, async () => {
        noteStep({ target: 'Second' })
        return ok
      })
    ])
    const final = seen.filter((e) => e.ok)
    expect(final.map((e) => `${e.bot}:${e.label}`).sort()).toEqual([
      'A:Clicked First',
      'B:Clicked Second'
    ])
  })

  it('reports a throw as a failed step and rethrows', async () => {
    const seen: AgentStepEvent[] = []
    await expect(
      trackStep(
        'browser_read',
        {},
        'Bot',
        (e) => seen.push(e),
        async () => {
          throw new Error('page crashed')
        }
      )
    ).rejects.toThrow('page crashed')
    expect(seen.at(-1)).toMatchObject({ ok: false, error: 'page crashed' })
  })
})
