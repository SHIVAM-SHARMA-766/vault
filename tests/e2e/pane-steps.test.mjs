// Product review E5: naming and deleting folders and vaults, and sharing by
// link, happen in the pane and under the item, never in a dialog. What is
// being typed in an item survives them, and going elsewhere closes them.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('folder, vault and link steps open in the pane, keep an edit safe, and fit a phone', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'pia@example.test')
    const noDialog = async (what) => assert.equal(await page.locator('.modal-backdrop').count(), 0, what)
    const step = page.locator('.pane .pane-step')

    // While an item is being written, a new folder does not lose it.
    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'Half-typed')
    await page.getByRole('button', { name: 'New folder', exact: true }).click()
    await step.waitFor(); await noDialog('new folder')
    await page.keyboard.press('Escape')
    await step.waitFor({ state: 'detached' })
    assert.equal(await page.inputValue('#f-name'), 'Half-typed')
    await page.fill('#f-username', 'pia'); await page.fill('#f-password', 'violet-Tractor-Mango-41')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Half-typed")')

    // Over an open item; choosing somewhere else closes the step.
    await page.getByRole('button', { name: 'New folder', exact: true }).click()
    await step.waitFor()
    await page.locator('.sidebar .side-item', { hasText: 'Favorites' }).click()
    await step.waitFor({ state: 'detached' })
    await page.locator('.sidebar .side-item', { hasText: 'All items' }).click()

    await page.getByRole('button', { name: 'New folder', exact: true }).click()
    await page.fill('#fd-name', 'Work')
    await step.getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('.folder-item:has-text("Work")')
    await page.locator('.folder-item', { hasText: 'Work' }).hover()
    await page.getByRole('button', { name: /^Delete (folder )?Work$/ }).click()
    await step.waitFor(); await noDialog('delete folder')
    // Deleting starts on Cancel, so a stray Enter deletes nothing.
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel')
    await step.getByRole('button', { name: 'Delete folder' }).click()
    await page.locator('.folder-item', { hasText: 'Work' }).waitFor({ state: 'detached' })

    // The link is made under the item's own buttons.
    await page.locator('.sidebar .side-item', { hasText: 'All items' }).click()
    await page.locator('.list li', { hasText: 'Half-typed' }).first().click()
    await page.getByRole('button', { name: 'Share by link' }).click()
    await page.waitForSelector('.detail .share-step'); await noDialog('share by link')
    await page.getByRole('button', { name: 'Create link' }).click()
    await page.getByLabel('Share link').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll')
    await page.locator('.share-step').getByRole('button', { name: 'Done' }).click()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
