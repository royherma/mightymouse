import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '../../../../../..')
const BASE = process.env.MM_SHOT_BASE || 'http://localhost:5273'
const URL = `${BASE}/link-pick-harness.local.html`
const SHOTS = process.env.MM_LINK_SHOTS || join(ROOT, '.claude/artifacts/link-pick')
const { _electron } = [ROOT, join(homedir(), '.cache/mm-screen-map')]
  .map((base) => {
    try {
      return createRequire(join(base, 'noop.js'))('playwright-core')
    } catch {
      return null
    }
  })
  .find(Boolean)
const PREVIEW = 'https://example.com/preview'
const GUIDE = 'https://example.com/guide'
const dir = mkdtempSync(join(tmpdir(), 'mm-link-pick-'))
mkdirSync(SHOTS, { recursive: true })

const running = new Set()

async function launch() {
  const app = await _electron.launch({
    executablePath: join(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    args: [join(HERE, 'main.cjs')],
    env: { ...process.env, MM_SHOT_URL: URL, MM_LINK_TEST_DIR: dir }
  })
  running.add(app)
  const page = await app.firstWindow()
  await page.getByText('the guide').waitFor({ timeout: 15000 })
  await page.getByText('Links open in: ').filter({ hasText: /app|browser/ }).waitFor()
  const calls = () => app.evaluate(() => globalThis.__calls)
  const rail = () => page.evaluate(() => window.__railOpens ?? [])
  return { app, page, calls, rail }
}

const saved = () => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).linksOpenIn

test('a right-click pick becomes the default and survives a restart', async (t) => {
  t.after(() => Promise.all([...running].map((app) => app.close().catch(() => undefined))))
  const first = await launch()
  const link = (name) => first.page.locator('a', { hasText: name }).first()
  await first.page.screenshot({ path: join(SHOTS, 'before.png') })

  await link('the guide').click()
  await first.page.waitForTimeout(300)
  assert.deepEqual(await first.rail(), [GUIDE], 'default pick opens in the Browser tab')
  assert.equal((await first.calls()).openExternal.length, 0)

  await first.app.evaluate(() => (globalThis.__menuPick = 'browser'))
  await link('example.com').click({ button: 'right' })
  await first.page.getByText('Links open in: browser').waitFor({ timeout: 5000 })
  assert.deepEqual((await first.calls()).linkMenu, [{ url: PREVIEW, canOpenHere: true }])
  assert.equal(saved(), 'browser')

  await link('the guide').click()
  await first.page.waitForTimeout(300)
  const after = await first.calls()
  assert.equal(after.linkMenu.length, 1, 'normal click skipped the menu')
  assert.deepEqual(after.openExternal, [
    { url: PREVIEW, from: 'menu' },
    { url: GUIDE, from: 'click' }
  ])
  assert.deepEqual(await first.rail(), [GUIDE], 'no new Browser tab open')
  await first.page.screenshot({ path: join(SHOTS, 'after.png') })
  await first.app.close()
  running.delete(first.app)

  const second = await launch()
  await second.page.getByText('Links open in: browser').waitFor({ timeout: 5000 })
  await second.page.locator('a', { hasText: 'the guide' }).first().click()
  await second.page.waitForTimeout(300)
  const restarted = await second.calls()
  assert.deepEqual(restarted.linkMenu, [], 'no menu after restart')
  assert.deepEqual(restarted.openExternal, [{ url: GUIDE, from: 'click' }])
  assert.deepEqual(await second.rail(), [])
  await second.page.screenshot({ path: join(SHOTS, 'after-restart.png') })
  await second.app.close()
  running.delete(second.app)
  console.log(`shots: ${SHOTS}`)
})
