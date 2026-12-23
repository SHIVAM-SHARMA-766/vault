// UI/UX plan, section E (docs/UI-UX-PLAN.md): Password health. E2 the score
// is a compact ring in its grade's colour beside its sentence, with the
// filters on the full width below; the score has a name for screen readers.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('E2: a compact, coloured score with the filters below it', async () => {
  const s = await start()
  try {
    const page = await s.person({ width: 1440, height: 900 })
    await s.register(page, 'ring@example.test')
    for (const [name, password] of [['Old forum', 'password1'], ['GitHub', 'Vq7#rLz2!pN9@kT4-long-enough']]) {
      await page.click('.topbar .btn-primary')
      await page.fill('#f-name', name)
      await page.fill('#f-password', password)
      await page.click('.editor-foot .btn-primary')
      await page.waitForSelector(`.detail h2:has-text("${name}")`)
    }
    await page.locator('.sidebar').getByRole('button', { name: /^Password health/ }).click()
    const ring = page.locator('.health-summary .health-score')
    await ring.waitFor()
    assert.equal(await ring.getAttribute('aria-label'), 'Score 50 out of 100')
    const [r, line, warn] = await ring.evaluate((el) => {
      const probe = (v) => { const p = document.createElement('i'); p.style.color = `var(${v})`; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c }
      return [getComputedStyle(el).borderTopColor, probe('--line'), probe('--warn')]
    })
    assert.notEqual(r, line, 'the ring is grey')
    assert.equal(r, warn, 'a fair score is drawn in the warning colour')
    const box = await ring.boundingBox()
    assert.ok(box.width <= 60, `the ring is ${box.width}px wide`)
    const [text, chips] = await Promise.all([page.locator('.health-text > .small').boundingBox(), page.locator('.health-chips').boundingBox()])
    assert.ok(Math.abs(text.y + text.height / 2 - (box.y + box.height / 2)) < 12, 'the sentence sits beside the score')
    assert.ok(chips.y >= box.y + box.height - 1 && chips.x <= box.x + 1, 'the filters run the full width below')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
