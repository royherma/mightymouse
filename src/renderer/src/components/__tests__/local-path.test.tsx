import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'
import { InlineMedia, hrefToPath } from '../local-path'

const CWD = '/Users/roy/Dev/App'
;(globalThis as { window?: unknown }).window = {
  api: { mediaUrl: (p: string) => `media://file/${encodeURIComponent(p)}` }
}

describe('local paths in agent text', () => {
  it('links absolute, relative, inline-code and markdown-link paths but not URLs', () => {
    const html = renderToStaticMarkup(
      <Markdown cwd={CWD}>
        {
          'Saved /Users/roy/Dev/App/.claude/artifacts/shot.png. Fixed in src/main/dock.ts:42, see `docs/notes.md`, [index](src/main/index.ts) and https://x.com/a/b.png or 1/2.5'
        }
      </Markdown>
    )
    const hrefs = [
      ...html.matchAll(/class="local-path[^"]*" href="([^"]+)"|href="([^"]+)" class="local-path/g)
    ].map((m) => m[1] ?? m[2])
    expect(hrefs).toEqual([
      `${CWD}/.claude/artifacts/shot.png`,
      `${CWD}/src/main/dock.ts`,
      `${CWD}/docs/notes.md`,
      `${CWD}/src/main/index.ts`
    ])
    expect(html).toContain('href="https://x.com/a/b.png"')
  })

  it('shows images and videos inline, not code files', () => {
    const html = renderToStaticMarkup(
      <InlineMedia text={'see /Users/roy/Dev/App/a.png and out/b.mp4 and src/c.ts'} cwd={CWD} />
    )
    expect(html.match(/<img/g)?.length).toBe(1)
    expect(html.match(/<video/g)?.length).toBe(1)
  })

  it('shows a video an agent linked as a file:/// URL', () => {
    const html = renderToStaticMarkup(
      <InlineMedia text={'[cut.mp4](file:///Users/roy/Dev/App/out/cut.mp4)'} cwd={CWD} />
    )
    expect(html.match(/<video/g)?.length).toBe(1)
  })

  it('opens a ~/ link in the home folder, not inside the project', () => {
    expect(hrefToPath('~/Desktop/my%20shot.png:12', CWD)).toBe('/Users/roy/Desktop/my shot.png')
    expect(hrefToPath('https://example.com/~/a.png', CWD)).toBeUndefined()
  })
})
