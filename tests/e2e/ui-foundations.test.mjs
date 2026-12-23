// UI/UX plan, section A (docs/UI-UX-PLAN.md): the shared pieces every screen
// uses. A1 a disabled button has no colour, A2 no coloured glow, A3 one left
// edge beside a sidebar, A4 a card at rest is a row, A5 short choices are not
// card-wide, A6 one inline-link style, A7 no empty filters, A9 no paging for
// one page. (A8, a plain note in the text font, is in markdown-notes.)

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const OWNER = 'foundations@example.test'

test('A1–A7, A9: buttons, widths, cards, selects, links, filters and paging', async () => {
  const s = await start({ owner: OWNER, edition: 'hosted' })
  try {
    const page = await s.person()

    // A1 A2: on the sign-in page, a disabled primary button is flat grey,
    // fully opaque, with no gradient and no shadow.
    await page.goto(`${s.base}/app/`)
    const off = page.locator('.btn-primary:disabled').first()
    await off.waitFor()
    const style = await off.evaluate((el) => { const c = getComputedStyle(el); return { image: c.backgroundImage, shadow: c.boxShadow, opacity: c.opacity } })
    assert.deepEqual(style, { image: 'none', shadow: 'none', opacity: '1' }, JSON.stringify(style))

    await s.register(page, OWNER)
    const enabled = await page.locator('.btn-primary:not(:disabled)').first().evaluate((el) => getComputedStyle(el).boxShadow)
    assert.doesNotMatch(enabled, /\b(?:79|91|124), (?:70|116)/, `no accent-coloured glow: ${enabled}`)

    // A3: Settings and the console start their content at the same x.
    await s.settings(page, 'Account')
    const settingsX = await page.locator('.settings-head h1').evaluate((el) => Math.round(el.getBoundingClientRect().x))

    // A4: the secret key at rest is a row like the master password beside it.
    assert.equal(await page.locator('section.setting-row[aria-labelledby="s-secret"]').count(), 1)
    assert.equal(await page.locator('[aria-labelledby="s-secret"]').getByRole('button', { name: 'Add a secret key' }).isVisible(), true)

    // A5: "Lock after" is as wide as its choices, not the card.
    await s.settings(page, 'Preferences')
    const sel = await page.getByLabel('Lock after').evaluate((el) => [el.getBoundingClientRect().width, el.closest('.settings-card').getBoundingClientRect().width])
    assert.ok(sel[0] < sel[1] / 2, `the select is ${sel[0]}px in a ${sel[1]}px card`)

    await s.menu(page, 'Admin console')
    await page.waitForSelector('.console-layout .admin-head h1')
    const consoleX = await page.locator('.console-layout .admin-head h1').first().evaluate((el) => Math.round(el.getBoundingClientRect().x))
    assert.equal(consoleX, settingsX, `settings start at ${settingsX}, the console at ${consoleX}`)

    // A6: the setup checklist's links all look alike, and an .env key is code.
    const deco = await page.locator('.admin-checklist .link').evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).textDecorationLine + ' ' + getComputedStyle(el).fontWeight))])
    assert.equal(deco.length, 1, deco.join(' | '))
    assert.match(deco[0], /underline/)
    assert.ok(await page.locator('.admin-checklist code', { hasText: 'SMTP_HOST' }).count() >= 1)

    // A7 A9: one account: no empty status filters and no paging.
    await page.locator('.console-layout .sidebar .side-item', { hasText: 'Users' }).click()
    await page.waitForSelector('.chip-row .chip')
    const counts = await page.locator('.chip-row .chip').evaluateAll((els) => els.map((el) => el.textContent.trim()))
    assert.ok(counts.every((c) => !/\D0$/.test(c) || /^All/.test(c)), counts.join(' | '))
    assert.equal(await page.getByRole('button', { name: 'Previous' }).count(), 0)
    assert.equal(await page.getByLabel('Rows per page').count(), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('A7: Password health lists only the problems there are', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'chips@example.test')
    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'Old forum')
    await page.fill('#f-password', 'password1')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Old forum")')
    await page.getByRole('button', { name: /^Password health/ }).click()
    await page.waitForSelector('.health-chips .chip')
    const chips = await page.locator('.health-chips .chip').evaluateAll((els) => els.map((el) => el.textContent.replace(/\s+/g, ' ').trim()))
    assert.equal(chips[0], 'All issues')
    assert.ok(chips.length >= 2 && chips.length < 6, chips.join(' | '))
    assert.ok(chips.slice(1).every((c) => !/ 0$/.test(c)), chips.join(' | '))
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
