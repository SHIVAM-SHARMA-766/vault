// UI/UX plan, section C (docs/UI-UX-PLAN.md): the vault list and its home.
// C1 an empty vault has one way in from the list, not three; C2 the list's
// header is one row on a wide screen, Password health included; C3 a
// favourite opened lately is not listed twice; C4 the counts are links in the
// greeting's line; C5 Password health's score is not repeated beside it.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

async function add(page, name, password) {
  await page.click('.topbar .btn-primary')
  await page.fill('#f-name', name)
  await page.fill('#f-password', password)
  await page.click('.editor-foot .btn-primary')
  await page.waitForSelector(`.detail h2:has-text("${name}")`)
}

test('C1–C5: the empty vault, the header row, the home pane and health', async () => {
  const s = await start()
  try {
    const page = await s.person({ width: 1440, height: 900 })
    await s.register(page, 'home@example.test')

    // C1: empty, the home pane offers no button of its own and no empty score.
    assert.equal(await page.locator('.home .btn-primary').count(), 0)
    assert.equal(await page.locator('.home .score-card').count(), 0)
    assert.equal(await page.locator('.list').getByRole('button', { name: 'Add an item' }).isVisible(), true)

    await add(page, 'GitHub', 'Vq7#rLz2!pN9@kT4-long-enough')
    await add(page, 'Old forum', 'password1')
    // A favourite, then opened: it is under "Opened lately" only.
    await page.locator('.row-item', { hasText: 'GitHub' }).click()
    await page.getByRole('button', { name: 'Toggle favorite' }).click()
    await page.waitForSelector('[aria-label="Toggle favorite"][title="Remove from favorites"]')
    await page.reload(); await s.unlock(page, 'home@example.test')
    await page.waitForSelector('.home .score-card')

    // C3
    const strips = await page.locator('.home-strip').evaluateAll((els) => els.map((el) => [el.getAttribute('aria-label'), el.querySelectorAll('.tile').length]))
    const lately = strips.find(([t]) => t === 'Opened lately')
    assert.ok(lately && lately[1] >= 1, JSON.stringify(strips))
    assert.equal(strips.find(([t]) => t === 'Favorites'), undefined, 'GitHub is listed twice')

    // C4: the counts are in the greeting's line, and lead to their lists.
    assert.equal(await page.locator('.stat-tiles').count(), 0)
    await page.locator('.home-counts').getByRole('button', { name: '1 favorite' }).click()
    await page.waitForSelector('.list-head h1:has-text("Favorites")')
    assert.deepEqual(await page.locator('.row-title').allTextContents(), ['GitHub'])

    // C2 C5: Password health keeps its header on one row, and the pane beside
    // it does not draw the score again.
    await page.locator('.sidebar').getByRole('button', { name: /^Password health/ }).click()
    await page.waitForSelector('.list-head h1:has-text("Password health")')
    const [title, tools] = await Promise.all([page.locator('.list-head h1').boundingBox(), page.locator('.list-tools').boundingBox()])
    assert.ok(Math.abs(title.y + title.height / 2 - (tools.y + tools.height / 2)) < 6, `the tools sit on another row: ${JSON.stringify({ title, tools })}`)
    assert.equal(await page.locator('.home .score-card').count(), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
