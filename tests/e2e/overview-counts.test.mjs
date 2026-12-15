// Product review R3: Refresh on the overview counts items again, rather than
// showing the count of a few minutes ago.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('Refresh on the overview counts again', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    const items = page.locator('.stat', { hasText: 'Encrypted items' }).locator('.stat-value')
    await s.menu(page, 'Admin console')
    await items.waitFor()
    assert.equal(await items.innerText(), '0')
    await page.locator('.workspace-switch').getByText('My vault').click()
    await page.getByRole('button', { name: 'New item' }).first().click()
    await page.fill('#f-name', 'Bank')
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('.detail h2:has-text("Bank")')
    await s.menu(page, 'Admin console')
    await items.waitFor()
    await page.getByRole('button', { name: 'Refresh' }).first().click()
    await page.waitForFunction(() => [...document.querySelectorAll('.stat')].find((e) => e.textContent.includes('Encrypted items'))?.querySelector('.stat-value').textContent === '1')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
