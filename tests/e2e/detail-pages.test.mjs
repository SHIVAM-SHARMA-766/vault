// Product review R2: an account and a tenant each open on a page with an
// address of its own, not a drawer over the list, and the list is as it was
// left on the way back.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('an account is a page: its address, back to the same list, and gone once deleted', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    for (const n of ['nora', 'noel', 'cy']) await s.register(await s.person(), `${n}@example.test`)
    await s.menu(owner, 'Admin console')
    await owner.locator('.console-layout .sidebar .side-item', { hasText: 'Users' }).click()
    // The whole list first, or "cy is gone" is true before anything has loaded.
    await owner.getByRole('button', { name: 'Open cy@example.test' }).waitFor()
    // Not a hex letter: the search also matches the start of an account's id.
    await owner.getByLabel('Search users').fill('no')
    await owner.getByRole('button', { name: 'Open cy@example.test' }).waitFor({ state: 'detached' })
    await owner.getByRole('button', { name: 'Open nora@example.test' }).click()

    await owner.getByRole('heading', { level: 1, name: 'nora@example.test' }).waitFor()
    assert.match(new URL(owner.url()).pathname, /^\/app\/console\/server\/users\/[^/]+$/)
    assert.equal(await owner.locator('h1').count(), 1)
    assert.equal(await owner.getByRole('dialog').count(), 0)
    assert.equal(await owner.locator('.users-table').count(), 0)
    assert.equal(await owner.locator('.sidebar .side-item[aria-current=page]').innerText(), 'Users')

    // Back, by the link and by the browser: the search is still there.
    await owner.getByRole('link', { name: 'All users' }).click()
    await owner.getByRole('button', { name: 'Open noel@example.test' }).waitFor()
    assert.equal(await owner.getByLabel('Search users').inputValue(), 'no')
    assert.equal(await owner.getByRole('button', { name: 'Open cy@example.test' }).count(), 0)
    await owner.getByRole('button', { name: 'Open nora@example.test' }).click()
    await owner.getByRole('heading', { level: 1, name: 'nora@example.test' }).waitFor()
    const address = new URL(owner.url()).pathname
    await owner.goBack()
    await owner.getByRole('button', { name: 'Open nora@example.test' }).waitFor()

    // Opened by its address, as from a bookmark.
    await owner.goto(s.base + address)
    await s.unlock(owner, 'owner@example.test')
    await owner.getByRole('heading', { level: 1, name: 'nora@example.test' }).waitFor()

    // It fits a phone.
    await owner.setViewportSize({ width: 390, height: 844 })
    assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    await owner.setViewportSize({ width: 1440, height: 900 })

    await owner.getByRole('button', { name: 'Delete account' }).click()
    await owner.fill('#del-confirm', 'delete')
    await owner.getByRole('button', { name: 'Delete permanently' }).click()
    await owner.getByRole('button', { name: 'Open noel@example.test' }).waitFor()
    assert.equal(new URL(owner.url()).pathname, '/app/console/server/users')
    assert.equal(await owner.getByRole('button', { name: 'Open nora@example.test' }).count(), 0)

    // An account that is gone says so.
    await owner.evaluate((x) => { history.pushState(null, '', x); window.dispatchEvent(new Event('vault:navigate')) }, address)
    await owner.locator('.admin-detail .alert-error').waitFor()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
