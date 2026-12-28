import { describe, expect, it } from 'vitest'
import { findScreenLinks } from '../agent-screen-links'
import { isHoverOpenPath } from '../hover-open-link'

const hrefs = (lines: string[], cols: number, cwd?: string): string[][] =>
  findScreenLinks(lines, cols, cwd).map((row) => row.map((l) => l.href))

describe('findScreenLinks', () => {
  it('gives every row of a cut-off URL the whole address', () => {
    const url = 'http://storyboard-lab-versions.localhost:5240/?concept=audio-hybrid-ai-video-shaders-1222&view=sheet'
    const lines = [
      '  Left: 0 · You: review Video #1 at',
      `  ${url.slice(0, 48)}`,
      `  ${url.slice(48, 96)}`,
      `  ${url.slice(96)} and send your comments.`
    ]
    expect(hrefs(lines, 53)).toEqual([[], [url], [url], [url]])
    expect(findScreenLinks(lines, 53)[3][0]).toMatchObject({ start: 2, end: 2 + url.length - 96 })
  })

  it('joins a URL broken at a hyphen', () => {
    const url = 'https://soulepreneur.com/posts/finger-paint-on-my-desk'
    expect(hrefs(['  https://soulepreneur.com/posts/finger-paint-on-', '  my-desk · Short link (/paint)'], 52)).toEqual([
      [url],
      [url]
    ])
  })

  it('joins a path cut mid-word and one cut after /private', () => {
    const path = '/private/tmp/claude-502/s/385169763116/scratchpad/mock.mjs'
    expect(hrefs([`     p='${path.slice(0, 44)}`, `     ${path.slice(44)}';s=open(p)`], 53)).toEqual([[path], [path]])
    expect(hrefs(['  /side-projects/worldview; S=/private', '  /tmp/claude-502/s/scratchpad'], 50)[1]).toEqual([
      '/private/tmp/claude-502/s/scratchpad'
    ])
  })

  it('leaves finished links alone', () => {
    expect(hrefs(['See https://a.com/x', 'and then stop'], 60)).toEqual([['https://a.com/x'], []])
    expect(hrefs(['https://a.com/aaaaaaaaaa', 'https://a.com/bbbbbbbbbb'], 24)).toEqual([
      ['https://a.com/aaaaaaaaaa'],
      ['https://a.com/bbbbbbbbbb']
    ])
    expect(hrefs(['/Users/me/aaaaaaaa/one.ts', 'and more'], 25)).toEqual([['/Users/me/aaaaaaaa/one.ts'], []])
  })

  it('opens home folder paths as full paths and skips ellipsis placeholders', () => {
    const row = 'hero: ~/Desktop/shop/.claude/shots/hero.png and cd ~/Desktop/Develop... and ~/...png and ~/...md'
    const [links] = findScreenLinks([row], 140, '/Users/me/shop')
    expect(links.map((l) => [row.slice(l.start, l.end), l.href])).toEqual([
      ['~/Desktop/shop/.claude/shots/hero.png', '/Users/me/Desktop/shop/.claude/shots/hero.png']
    ])
  })

  it('auto-opens images, PDFs, videos, and HTML previews on hover, leaving code and text click-only', () => {
    expect(isHoverOpenPath('/Users/me/a.png')).toBe(true)
    expect(isHoverOpenPath('/Users/me/a.jpg')).toBe(true)
    expect(isHoverOpenPath('/Users/me/a.pdf')).toBe(true)
    expect(isHoverOpenPath('/Users/me/a.mp4')).toBe(true)
    expect(isHoverOpenPath('/Users/me/a.mov')).toBe(true)
    expect(isHoverOpenPath('/Users/me/preview.html')).toBe(true)
    expect(isHoverOpenPath('/Users/me/preview.htm')).toBe(true)
    expect(isHoverOpenPath('/Users/me/a.md')).toBe(false)
    expect(isHoverOpenPath('/Users/me/a.ts')).toBe(false)
    expect(isHoverOpenPath('/Users/me/a.json')).toBe(false)
    expect(isHoverOpenPath('/Users/me/folder')).toBe(false)
  })
})
