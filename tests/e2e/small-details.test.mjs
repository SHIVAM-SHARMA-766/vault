// Product review P4–P6: no score where nothing was checked, targets a finger
// can hit, and no heading over an empty list.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('an empty organization has no score, and a phone has room for a finger', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    // An empty vault: no Types heading, and one spelling of Favorites.
    await page.locator('.sidebar .side-item', { hasText: 'Favorites' }).waitFor()
    assert.equal(await page.locator('.sidebar-heading', { hasText: 'Types' }).count(), 0)
    assert.equal(await page.getByText('Favourites').count(), 0)

    await page.locator('.sidebar .side-item', { hasText: 'Password health' }).click()
    await page.getByText('No passwords to check yet').waitFor()
    assert.equal(await page.locator('.health-score').getAttribute('aria-label'), 'No score yet')

    await s.menu(page, 'Organizations')
    await page.getByRole('button', { name: 'New organization' }).click()
    await page.fill('#o-name', 'Acme')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForSelector('#ork-title')
    await page.getByLabel('I have stored it somewhere safe').check()
    await page.getByRole('button', { name: 'Done' }).click()
    await s.manage(page, 'Acme', 'Collections')
    await s.newCollection(page, 'Finance')
    await s.manage(page, 'Acme', 'Password health')
    await page.getByText('Nothing to check yet').waitFor()
    assert.equal(await page.locator('.health-score').getAttribute('aria-label'), 'No score yet')
    assert.equal(await page.getByText('No password needs attention').count(), 0)
    await page.locator('.health-collection', { hasText: 'No items yet' }).waitFor()

    await page.setViewportSize({ width: 390, height: 844 })
    const tall = async (what, locator) => {
      const box = await locator.boundingBox()
      assert.ok(box && box.height >= 44, `${what} is ${box?.height}px tall`)
    }
    await tall('a breadcrumb', page.locator('.crumbs a').first())
    const go = (to) => page.evaluate((x) => { history.pushState(null, '', x); window.dispatchEvent(new Event('vault:navigate')) }, to)
    await go('/app/console/server/users')
    await page.locator('.search-field input').waitFor()
    await tall('the users search', page.locator('.search-field'))
    await go('/app/settings/preferences')
    await page.getByLabel('Default length').waitFor()
    await tall('the length slider', page.getByLabel('Default length'))
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
