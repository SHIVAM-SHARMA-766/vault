// Groups and collections pages (product review O2): made on a page of their
// own, opened from a list, renamed, given to a group and taken back, and
// deleted with an inline confirmation (a collection by typing its name).

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('collections and groups have their own pages: rename, give and take back, delete', async () => {
  const s = await start()
  try {
    const a = await s.person()
    await s.register(a, 'owner@example.test')
    await s.menu(a, 'Organizations')
    await a.getByRole('button', { name: /^(New organization|Create your company)$/ }).click()
    await a.fill('#o-name', 'Acme')
    await a.getByRole('button', { name: 'Create', exact: true }).click()
    await a.waitForSelector('#ork-title')
    await a.getByLabel('I have stored it somewhere safe').check()
    await a.getByRole('button', { name: 'Done' }).click()

    await s.manage(a, 'Acme', 'Collections')
    await s.newCollection(a, 'Finance')
    await s.manage(a, 'Acme', 'Groups')
    await s.newGroup(a, 'Accounts team')

    // A collection page: renamed in place, the crumb follows.
    await s.manage(a, 'Acme', 'Collections')
    await s.openCollection(a, 'Finance')
    await a.getByRole('button', { name: 'Rename' }).click()
    await a.fill('input[aria-label="Collection name"]', 'Finance & payroll')
    await a.getByRole('button', { name: 'Save', exact: true }).click()
    await a.locator('.entity-title h2', { hasText: 'Finance & payroll' }).waitFor()
    await a.locator('.crumbs-admin li[aria-current="page"]', { hasText: 'Finance & payroll' }).waitFor()

    // Given to the group from the collection, seen from the group, taken back there.
    await a.selectOption('select[aria-label="Member"]', { label: 'Accounts team' })
    await a.getByRole('button', { name: 'Give access' }).click()
    await a.waitForSelector('text=Accounts team can open Finance & payroll', { state: 'attached' })
    await s.manage(a, 'Acme', 'Groups')
    assert.match(await a.getByRole('button', { name: 'Open Accounts team' }).textContent(), /1 collection/)
    await s.openGroup(a, 'Accounts team')
    await a.getByRole('button', { name: 'Take Finance & payroll away from Accounts team' }).click()
    await a.waitForSelector('text=This group opens no collection yet.')

    // Deleting the group is confirmed on the page.
    await a.getByRole('button', { name: 'Delete group…' }).click()
    await a.getByRole('button', { name: 'Delete group', exact: true }).click()
    await a.getByRole('button', { name: 'New group' }).waitFor()
    assert.equal(await a.getByRole('button', { name: 'Open Accounts team' }).count(), 0)

    // Deleting a collection needs its name typed.
    await s.manage(a, 'Acme', 'Collections')
    await s.openCollection(a, 'Finance & payroll')
    await a.getByRole('button', { name: 'Delete collection…' }).click()
    const del = a.getByRole('button', { name: 'Delete collection', exact: true })
    assert.equal(await del.isDisabled(), true)
    await a.fill('#danger-type', 'Finance')
    assert.equal(await del.isDisabled(), true, 'not until the whole name is typed')
    await a.fill('#danger-type', 'Finance & payroll')
    await del.click()
    await a.waitForSelector('text=No collections yet.')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
