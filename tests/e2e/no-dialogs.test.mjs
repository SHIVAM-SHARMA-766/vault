// Product review E4: what used to open a dialog over the admin console is a
// step on the page: deleting an account, sending an invitation again,
// publishing the website, and an organization's recovery key.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('admin steps happen on the page, never in a dialog over it', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    const bob = await s.person()
    await s.register(bob, 'bob@example.test')
    const side = (label) => owner.locator('.console-layout .sidebar .side-item', { hasText: label })
    const noDialog = async (what) => assert.equal(await owner.locator('.modal-backdrop').count(), 0, what)

    await s.menu(owner, 'Admin console')
    // An invitation again: under its own row; Escape leaves it alone.
    await side('Invitations').click()
    await owner.getByRole('button', { name: 'Invite someone' }).click()
    await owner.fill('#inv-label', 'Eve')
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    const code = async () => (await owner.locator('.issued code').first().textContent())?.trim()
    await owner.waitForSelector('.issued code')
    const first = await code()
    const again = owner.getByRole('button', { name: 'Send the invitation for Eve again' })
    await again.click()
    await owner.locator('.row-form').waitFor(); await noDialog('send again')
    await owner.keyboard.press('Escape')
    await owner.locator('.row-form').waitFor({ state: 'detached' })
    assert.equal(await code(), first)
    await again.click()
    await owner.getByRole('button', { name: 'Send a fresh code' }).click()
    await owner.locator('.row-form').waitFor({ state: 'detached' })
    assert.notEqual(await code(), first)

    // Publishing: asked under the page's head, with what changed.
    await side('Website').click()
    await owner.locator('.site-body input[type=text], .site-body input:not([type])').first().fill('A new line')
    await owner.getByRole('button', { name: 'Save draft' }).click()
    await owner.getByRole('button', { name: 'Publish', exact: true }).click()
    await owner.waitForSelector('#pub-title'); await noDialog('publish')
    await owner.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await owner.locator('#pub-title').count(), 0)

    // Deleting an account: typed, in the danger zone; Cancel keeps it.
    await side('Users').click()
    await owner.getByRole('button', { name: 'Open bob@example.test' }).click()
    await owner.getByRole('button', { name: 'Delete account' }).click()
    await owner.waitForSelector('.admin-detail #del-title'); await noDialog('delete account')
    const go = owner.getByRole('button', { name: 'Delete permanently' })
    assert.equal(await go.isDisabled(), true)
    await owner.locator('.step-danger').getByRole('button', { name: 'Cancel' }).click()
    await owner.getByRole('button', { name: 'Delete account' }).click()
    await owner.fill('#del-confirm', 'delete')
    await go.click()
    await owner.locator('.admin-detail').waitFor({ state: 'detached' })
    await owner.getByRole('button', { name: 'Open bob@example.test' }).waitFor({ state: 'detached' })

    // A new organization's recovery key takes the form's place.
    await s.menu(owner, 'Organizations')
    await owner.getByRole('button', { name: 'New organization' }).click()
    await owner.fill('#o-name', 'Acme')
    await owner.getByRole('button', { name: 'Create', exact: true }).click()
    await owner.waitForSelector('.key-shown .recovery-key code'); await noDialog('recovery key')
    const done = owner.getByRole('button', { name: 'Done' })
    assert.equal(await done.isDisabled(), true)
    await owner.getByLabel('I have stored it somewhere safe').check()
    await done.click()
    await owner.waitForSelector('.console-org h1:has-text("People")')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
