import { describe, expect, it } from 'vitest'
import { screenError, stepDoing, stepsSummary } from '../session-steps'

describe('stepsSummary: plain words for a run of tool steps', () => {
  it('one step reads as a capitalised sentence', () => {
    expect(stepsSummary(['Bash'])).toBe('Ran a command')
    expect(stepsSummary(['Write'])).toBe('Created a file')
  })

  it('counts steps per kind, in first-seen order, with plurals', () => {
    expect(stepsSummary(['Read', 'Bash', 'Read'])).toBe('3 steps · read 2 files, ran a command')
  })

  it('merges tools that do the same kind of thing', () => {
    expect(stepsSummary(['Edit', 'MultiEdit'])).toBe('2 steps · changed 2 files')
    expect(stepsSummary(['Grep', 'Glob', 'Grep'])).toBe('3 steps · searched the code 3 times')
    expect(stepsSummary(['Task', 'Agent'])).toBe('2 steps · asked helper agents 2 times')
  })

  it('an unknown tool falls back to its own name', () => {
    expect(stepsSummary(['mcp__browser'])).toBe('Mcp__browser')
    expect(stepsSummary(['Read', 'mcp__browser'])).toBe('2 steps · read a file, mcp__browser')
  })
})

describe('stepDoing: the live working bubble', () => {
  it('names what a known tool is doing and stays quiet for unknown ones', () => {
    expect(stepDoing('WebSearch')).toBe('Looking something up online')
    expect(stepDoing('TodoWrite')).toBe('Updating its checklist')
    expect(stepDoing('mcp__browser')).toBeUndefined()
  })
})

describe('screenError: the on-screen error shown when an agent ends without replying', () => {
  it('reads an "Error:" line and joins the sentence that follows', () => {
    expect(screenError('$ run\nError: Model not found\nPick another model\n')).toBe('Model not found. Pick another model')
  })

  it('does not double the full stop when the error line already ends a sentence', () => {
    expect(screenError('error: Key expired.\nMake a new one')).toBe('Key expired. Make a new one')
  })

  it('joins a wrapped lowercase continuation without a full stop', () => {
    expect(screenError('Error: the request failed because\nthe server hung up')).toBe('the request failed because the server hung up')
  })

  it('stops before a labelled line such as Usage:', () => {
    expect(screenError('Error: unknown flag --x\nUsage: codex [options]')).toBe('unknown flag --x')
  })

  it('reads a ■ banner but not a ■ status line with a · separator', () => {
    expect(screenError('■ This API key has expired.')).toBe('This API key has expired.')
    expect(screenError('■ Working · 12s')).toBeUndefined()
  })

  it('takes the last error on screen and ignores ANSI colour codes', () => {
    expect(screenError('Error: old\n\n\x1b[31mError: new one\x1b[0m')).toBe('new one')
  })

  it('an empty "Error:" line is not an error message', () => {
    expect(screenError('Error:\n')).toBeUndefined()
  })
})
