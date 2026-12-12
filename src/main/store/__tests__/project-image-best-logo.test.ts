import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, relative } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { discoverProjectImage } from '../project-image'

let repo = ''
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'mm-logo-'))
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

function pick(files: string[], name = 'Pet FOMO'): string | null {
  for (const file of files) {
    mkdirSync(dirname(join(repo, file)), { recursive: true })
    writeFileSync(join(repo, file), '')
  }
  const hit = discoverProjectImage(repo, name)
  return hit && relative(repo, hit)
}

describe('discoverProjectImage picks the project logo', () => {
  it('the largest usable icon size wins in the same folder', () => {
    expect(pick(['public/icon-16.png', 'public/icon-100.png', 'public/icon-512.png', 'public/favicon.ico'])).toBe('public/icon-512.png')
  })

  it('a file carrying the project name beats a generic icon beside it', () => {
    expect(pick(['assets/icon.png', 'assets/acme-icon.png'])).toBe('assets/acme-icon.png')
  })

  it('the plain logo beats a bigger white-on-dark variant', () => {
    expect(pick(['brand/acme-logo-white-512.png', 'brand/acme-logo.png'])).toBe('brand/acme-logo.png')
  })

  it('the repo own icon beats one deeper in a sub-app', () => {
    expect(pick(['apps/other/public/apple-touch-icon.png', 'icon.png'])).toBe('icon.png')
  })

  it('never uses pictures from docs, screenshots, tests or installed packages', () => {
    expect(pick(['docs/logo.png', 'screenshots/icon.png', 'tests/fixtures/icon.png', 'node_modules/x/logo.png', 'dist/icon.png'])).toBeNull()
  })

  it('never uses a picture that is not a logo, or another brand logo', () => {
    expect(pick(['hero.png', 'team-photo.jpg', 'stripe-logo.png', 'icon.txt'])).toBeNull()
  })

  it('a folder that is gone gives no picture', () => {
    expect(discoverProjectImage(join(repo, 'gone'), 'Pet FOMO')).toBeNull()
  })
})
