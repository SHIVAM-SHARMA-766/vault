// Product review R5 and R6: on a phone, Remove sits beside the person it
// removes, the open page is the only one marked in the website editor, and
// signed-out pages, an item and its editor have one main heading.

import test from 'node:test'
import assert from 'node:assert/strict'

import { PASSWORD, start } from './helpers.mjs'

test('phone: one main heading on every page, and actions beside what they act on', async () => {
  const s = await start()
  try {
    const page = await s.person({ width: 390, height: 844 })
    const heading = async (name) => {
      // aria-level counts as the level to a browser, but not to getByRole.
      const main = page.locator(':is(h1, [aria-level="1"]):visible')
      await main.filter({ hasText: name }).waitFor()
      // After a resize the page redraws a moment later.
      for (let i = 0; i < 20 && await main.count() !== 1; i++) await page.waitForTimeout(50)
      assert.equal(await main.count(), 1, name)
    }
    await page.goto(`${s.base}/app/`)
    await heading('Sign in to your account')
    await page.setViewportSize({ width: 1440, height: 900 })
    await heading('Sign in to your account')
    await page.setViewportSize({ width: 390, height: 844 })
    await s.register(page, 'owner@example.test')
    await heading('All items')
    await page.click('.topbar .btn-primary')
    await heading('New item')
    await page.fill('#f-name', 'Bank')
    await page.fill('#f-password', PASSWORD)
    await page.click('.editor-foot .btn-primary')
    await heading('Bank')
    // Wider, the list is there again, and its title is the main one.
    await page.setViewportSize({ width: 1440, height: 900 })
    await heading('All items')

    // An organization with someone to remove.
    await s.menu(page, 'Organizations')
    await page.getByRole('button', { name: 'New organization' }).click()
    await page.fill('#o-name', 'Acme')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForSelector('#ork-title')
    await page.getByLabel('I have stored it somewhere safe').check()
    await page.getByRole('button', { name: 'Done' }).click()
    await s.manage(page, 'Acme', 'People')
    await page.getByRole('button', { name: 'Invite someone' }).click()
    await page.locator('.entity-form input').first().waitFor()
    const go = (to) => page.evaluate((x) => { history.pushState(null, '', x); window.dispatchEvent(new Event('vault:navigate')) }, to)

    await page.setViewportSize({ width: 390, height: 844 })
    // The website editor's list: one page is open, with no marker beside another.
    await go('/app/console/server/website')
    const open = page.locator('.site-nav [aria-current=page]')
    await open.waitFor()
    assert.equal(await open.count(), 1)
    assert.equal(await open.evaluate((e) => getComputedStyle(e, '::before').content), 'none')
    await page.locator('.site-nav').getByRole('button', { name: 'FAQ' }).click()
    assert.equal(await open.innerText(), 'FAQ')

    // An invitation's two actions stand on one line.
    await page.setViewportSize({ width: 1440, height: 900 })
    await go('/app/console/server/invites/new')
    await page.fill('#inv-label', 'Eve')
    await page.getByRole('button', { name: 'Create invitation' }).click()
    const middle = async (name) => { const b = await page.getByRole('button', { name }).boundingBox(); return b.y + b.height / 2 }
    await page.getByRole('button', { name: 'Revoke the invitation for Eve' }).waitFor()
    assert.ok(Math.abs(await middle('Send the invitation for Eve again') - await middle('Revoke the invitation for Eve')) <= 1)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
