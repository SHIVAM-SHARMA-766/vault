// Product review, fourth pass (S1–S6): on a phone everything in the left
// column can be reached and notifications can be read; a keyboard can skip to
// the page; and a link or an address that leads nowhere says what to do.

import test from 'node:test'
import assert from 'node:assert/strict'

import { PASSWORD, start } from './helpers.mjs'

test('a phone can browse folders, vaults and shared collections, and read notifications', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    await s.menu(page, 'Organizations')
    await page.getByRole('button', { name: 'New organization' }).click()
    await page.fill('#o-name', 'Acme')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForSelector('#ork-title')
    await page.getByLabel('I have stored it somewhere safe').check()
    await page.getByRole('button', { name: 'Done' }).click()
    await s.manage(page, 'Acme', 'Collections')
    await s.newCollection(page, 'Finance')
    await page.locator('.workspace-switch').getByText('My vault').click()

    await page.setViewportSize({ width: 390, height: 844 })
    const browse = page.getByRole('button', { name: 'Browse', exact: true })
    await browse.click()
    await page.locator('h1:visible', { hasText: 'Browse' }).waitFor()
    assert.equal(await page.locator('.layout .list').isVisible(), false)
    await page.locator('.sidebar .side-item', { hasText: 'Password health' }).waitFor()
    await page.locator('.sidebar .side-item', { hasText: 'Finance' }).click()
    await page.locator('h1:visible', { hasText: 'Acme / Finance' }).waitFor()
    assert.equal(await page.locator('.sidebar').isVisible(), false)
    // Going back changes nothing, and a new folder can be made from there.
    await browse.click()
    await page.getByRole('button', { name: 'Back to items' }).click()
    await page.locator('h1:visible', { hasText: 'Acme / Finance' }).waitFor()
    await browse.click()
    await page.getByRole('button', { name: 'New folder', exact: true }).click()
    await page.locator('.pane').waitFor()
    assert.equal(await page.locator('.sidebar').isVisible(), false)
    await page.locator('.pane input').first().fill('Work')
    await page.locator('.pane').getByRole('button', { name: 'Save' }).click()
    await page.locator('h1:visible', { hasText: 'Work' }).waitFor()

    // Notifications stay on the screen.
    await page.locator('.bell').click()
    const box = await page.locator('.notes-pop').boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('a keyboard skips to the page, and dead ends say what to do', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    await owner.click('.topbar .btn-primary')
    await owner.fill('#f-name', 'Printer')
    await owner.fill('#f-password', PASSWORD)
    await owner.click('.editor-foot .btn-primary')
    await owner.waitForSelector('.detail h2:has-text("Printer")')
    await owner.getByRole('button', { name: 'Share by link' }).click()
    await owner.selectOption('#sl-views', '1')
    await owner.getByRole('button', { name: 'Create link' }).click()
    const url = await owner.getByLabel('Share link').inputValue()

    await s.menu(owner, 'Admin console')
    await owner.locator('.admin-main h1').waitFor()
    const skip = owner.getByRole('button', { name: 'Skip to content' })
    await skip.focus()
    assert.ok((await skip.boundingBox()).height > 30)
    await owner.keyboard.press('Enter')
    assert.equal(await owner.evaluate(() => document.activeElement?.tagName), 'MAIN')
    await owner.keyboard.press('Tab')
    assert.equal(await owner.evaluate(() => !!document.activeElement?.closest('main')), true)

    // A used-up link offers no button that cannot work.
    const first = await s.person()
    await first.goto(url)
    await first.getByRole('button', { name: 'Open it' }).click()
    await first.waitForSelector('h1:has-text("Printer")')
    const late = await s.person()
    await late.goto(url)
    await late.getByRole('button', { name: 'Open it' }).click()
    await late.waitForSelector('h1:has-text("This link cannot be opened")')
    assert.equal(await late.getByRole('button', { name: 'Open it' }).count(), 0)

    // Someone with nothing to administer is shown the way back.
    const bob = await s.person()
    await s.register(bob, 'bob@example.test')
    await bob.evaluate(() => { history.pushState(null, '', '/app/console/server/users'); window.dispatchEvent(new Event('vault:navigate')) })
    await bob.getByRole('link', { name: 'Back to your vault' }).click()
    await bob.locator('h1', { hasText: 'All items' }).waitFor()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
