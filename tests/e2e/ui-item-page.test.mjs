// UI/UX plan, section D (docs/UI-UX-PLAN.md): the item page and editor.
// D1 the toolbar names its actions, everyday ones first, and on a phone the
// rest are a labelled row under "More"; D2 the editor's side-by-side inputs
// line up; D3 a login's fields pair up; D4 a website icon is not a white tile
// in the dark.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('D1–D4: toolbar, editor rows, login grid and dark icons', async () => {
  const s = await start()
  try {
    const page = await s.person({ width: 1440, height: 900 })
    await s.register(page, 'item@example.test')
    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'GitHub')

    // D2 D3: username beside password, the two inputs level; the website on
    // its own row; the one-time code beside the reminder.
    const box = async (sel) => page.locator(sel).boundingBox()
    const [user, pass, url, totp, rotate] = await Promise.all(['#f-username', '#f-password', '#f-url', '#f-totpSecret', '#f-rotate'].map(box))
    assert.ok(Math.abs(user.y - pass.y) <= 1, `username at ${user.y}, password at ${pass.y}`)
    assert.ok(url.y > pass.y && url.width > pass.width * 1.8, 'the website has a row of its own')
    assert.ok(Math.abs(totp.y - rotate.y) <= 1, `the code at ${totp.y}, the reminder at ${rotate.y}`)

    await page.fill('#f-url', 'https://github.com')
    await page.fill('#f-password', 'Vq7#rLz2!pN9@kT4-long')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("GitHub")')

    // D1: on a wide screen every action shows its name; Edit comes first.
    const names = await page.locator('.detail-actions .btn').evaluateAll((els) => els.map((el) => el.textContent.trim()))
    assert.equal(names[0], 'Edit', names.join(' | '))
    assert.ok(names.includes('Send link') && names.includes('History') && names.includes('Delete'), names.join(' | '))

    // On a phone: named everyday actions, the rest behind More, in a row.
    await page.setViewportSize({ width: 390, height: 844 })
    const more = page.getByRole('button', { name: 'More actions' })
    await more.waitFor()
    const edit = page.locator('.detail-actions').getByRole('button', { name: 'Edit' })
    assert.equal(await edit.locator('.btn-label').isVisible(), true, 'Edit is named on a phone')
    assert.equal(await page.getByRole('button', { name: 'Delete', exact: true }).count(), 0)
    assert.equal(await more.getAttribute('aria-expanded'), 'false')
    const [e, m] = await Promise.all([edit.boundingBox(), more.boundingBox()])
    assert.ok(Math.abs(e.y - m.y) <= 1, 'More sits on the row of the named actions')
    await more.click()
    assert.equal(await more.getAttribute('aria-expanded'), 'true')
    const row = page.locator('#detail-more')
    assert.deepEqual(await row.locator('.btn-label:visible').allTextContents(), ['History', 'Archive', 'Delete'])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll')

    // D4: in the dark the icon tile is not pure white.
    const dark = await s.person({ width: 1440, height: 900, scheme: 'dark' })
    await dark.goto(`${s.base}/app/`); await s.unlock(dark, 'item@example.test')
    const tile = dark.locator('.monogram-icon').first()
    if (await tile.count()) assert.notEqual(await tile.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
    else assert.equal(await dark.evaluate(() => { const el = document.createElement('span'); el.className = 'monogram-icon'; document.body.append(el); return getComputedStyle(el).backgroundColor }), 'rgb(214, 218, 226)')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
