// Product review P2: every page has one main heading, in one size, and a page
// for one group or collection is titled with its name, not the list's.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('one main heading per page, the same everywhere in the console', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    const heading = async (text) => {
      await page.locator('h1', { hasText: text }).waitFor()
      const all = await page.locator('h1:visible').evaluateAll((els) => els.map((e) => ({ text: [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(''), size: getComputedStyle(e).fontSize })))
      assert.equal(all.length, 1, `${text}: ${JSON.stringify(all)}`)
      assert.equal(all[0].text, text)
      return all[0].size
    }
    await heading('All items')

    await s.menu(page, 'Organizations')
    const size = await heading('My organizations')
    await page.getByRole('button', { name: 'New organization' }).click()
    await page.fill('#o-name', 'Acme')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForSelector('#ork-title')
    await page.getByLabel('I have stored it somewhere safe').check()
    await page.getByRole('button', { name: 'Done' }).click()

    for (const [section, kind, name] of [['Groups', 'group', 'Engineering'], ['Collections', 'collection', 'Finance']]) {
      await s.manage(page, 'Acme', section)
      assert.equal(await heading(section), size)
      await page.getByRole('button', { name: `New ${kind}` }).click()
      assert.equal(await heading(`New ${kind}`), size)
      await page.fill('#entity-name', name)
      await page.getByRole('button', { name: `Create ${kind}` }).click()
      assert.equal(await heading(name), size)
    }
    // The trail leads back: to the organization, then to the console.
    await page.locator('.crumbs').getByRole('link', { name: 'Acme' }).click()
    await heading('People')
    await page.locator('.crumbs').getByRole('link', { name: 'Admin console' }).click()
    assert.equal(await heading('Overview'), size)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
