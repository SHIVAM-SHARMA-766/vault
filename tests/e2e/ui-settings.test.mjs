// UI/UX plan, section F (docs/UI-UX-PLAN.md): Settings. F1 each Security
// card says what it is in two lines at most; F2 an empty list in Emergency
// access looks like every other empty list; F3 no fingerprint card for
// someone with no organization (it stays under Account → Identity key).

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('F1–F3: short card texts, one empty state, the fingerprint where it is needed', async () => {
  const s = await start()
  try {
    const page = await s.person({ width: 1440, height: 900 })
    await s.register(page, 'prefs@example.test')

    // F1
    await s.settings(page, 'Security')
    await page.waitForSelector('.settings-card')
    const tall = await page.locator('.settings-card > p.muted.small').evaluateAll((els) => els.filter((el) => el.offsetParent)
      .map((el) => [el.textContent.slice(0, 40), Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))])
      .filter(([, lines]) => lines > 2))
    assert.deepEqual(tall, [], 'these card texts run past two lines')

    // F2
    await s.settings(page, 'Emergency access')
    const empties = page.locator('[aria-labelledby="s-emergency"] .admin-empty, [aria-labelledby="s-trusted-by"] .admin-empty')
    await empties.first().waitFor()
    assert.deepEqual(await empties.locator('h3').allTextContents(), ['No trusted contacts yet', 'Nobody has named you yet'])

    // F3
    await s.menu(page, 'Organizations')
    await page.waitForSelector('text=No organizations yet')
    assert.equal(await page.locator('#o-fp').count(), 0)
    await s.settings(page, 'Account')
    assert.match(await page.locator('.fingerprint code').first().textContent(), /^[0-9a-f]{4}( [0-9a-f]{4}){7}$/)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
