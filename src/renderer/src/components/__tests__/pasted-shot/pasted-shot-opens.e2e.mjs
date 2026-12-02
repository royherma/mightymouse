import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '../../../../../..')
const BASE = process.env.MM_SHOT_BASE || 'http://localhost:5273'
const SHOTS = process.env.MM_PASTED_SHOTS || join(ROOT, '.claude/artifacts/pasted-shot')
const SHOT = '/Users/harness/.cache/clipaste/shot-sha256-3903e43f.png'
const WANT = 'file://' + encodeURI(SHOT)
const { _electron } = [ROOT, join(homedir(), '.cache/mm-screen-map')]
  .map((base) => {
    try {
      return createRequire(join(base, 'noop.js'))('playwright-core')
    } catch {
      return null
    }
  })
  .find(Boolean)
mkdirSync(SHOTS, { recursive: true })

async function openSession() {
  const app = await _electron.launch({
    executablePath: join(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    args: [join(ROOT, 'scripts/ui-shots/offscreen-main.cjs')],
    env: { ...process.env, MM_SHOT_URL: `${BASE}/mighty-harness.local.html?state=pasted`, MM_SHOT_W: '1512', MM_SHOT_H: '860' }
  })
  const page = await app.firstWindow()
  await page.getByText('Fix login bug', { exact: true }).first().click({ timeout: 15000 })
  await page.getByText('also for this now').waitFor({ timeout: 10000 })
  await page.waitForTimeout(600)
  const opened = async () => {
    await page.getByTitle(WANT).first().waitFor({ timeout: 5000 }).catch(() => undefined)
    return page.evaluate(() => [...document.querySelectorAll('[title^="file://"]')].map((e) => e.title))
  }
  return { app, page, opened }
}

test('the screenshot path in your own message opens in the Browser panel', async () => {
  const { app, page, opened } = await openSession()
  try {
    const link = page.locator('.session-detail-said a.local-path').first()
    assert.equal(await link.getAttribute('href'), SHOT)
    await page.screenshot({ path: join(SHOTS, 'path-before.png') })
    await link.click()
    assert.deepEqual(await opened(), [WANT])
    await page.screenshot({ path: join(SHOTS, 'path-after.png') })
  } finally {
    await app.close()
  }
})

test('the thumbnail in your own message opens the same image in the Browser panel', async () => {
  const { app, page, opened } = await openSession()
  try {
    const thumb = page.locator('.session-detail-said button[aria-label^="Open "]').first()
    await page.screenshot({ path: join(SHOTS, 'thumb-before.png') })
    await thumb.click()
    assert.deepEqual(await opened(), [WANT])
    await page.screenshot({ path: join(SHOTS, 'thumb-after.png') })
  } finally {
    await app.close()
  }
})
