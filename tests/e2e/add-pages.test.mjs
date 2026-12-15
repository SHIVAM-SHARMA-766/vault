// Product review P3: People and Permission sets show the list first. Inviting
// someone, and making or changing a set, each have a page of their own.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('inviting someone and making a permission set each have a page', async () => {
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
    const at = (end) => page.waitForURL((u) => u.pathname.endsWith(end))

    // People: only the list, until you ask to invite.
    await s.manage(page, 'Acme', 'People')
    assert.equal(await page.locator('input[aria-label="Email to invite"]').count(), 0)
    await page.getByRole('button', { name: 'Invite someone' }).click()
    await at('/members/new')
    await page.locator('h1', { hasText: 'Invite someone' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Invite', exact: true }).isDisabled(), true)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await at('/members')

    await page.getByRole('button', { name: 'Invite someone' }).click()
    await page.fill('input[aria-label="Email to invite"]', 'ravi@example.test')
    await page.fill('input[aria-label="Name for this member"]', 'Ravi')
    await page.selectOption('#oi-role', 'guest')
    await page.locator('#guest-until').waitFor()
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await at('/members')
    await page.locator('.device-row', { hasText: 'Ravi' }).getByText('has not joined yet').waitFor()

    // Permission sets: a page to make one, and the same page to change it.
    await s.manage(page, 'Acme', 'Permission sets')
    await page.getByRole('button', { name: 'New permission set' }).click()
    await at('/sets/new')
    await page.fill('#set-name', 'Auditor')
    await page.getByRole('button', { name: 'Save set' }).click()
    await at('/sets')
    await page.getByRole('button', { name: 'Edit Auditor' }).click()
    await page.locator('h1', { hasText: 'Edit Auditor' }).waitFor()
    assert.equal(await page.inputValue('#set-name'), 'Auditor')
    await page.fill('#set-name', 'Reviewer')
    await page.getByRole('button', { name: 'Save set' }).click()
    await page.locator('.set-row', { hasText: 'Reviewer' }).waitFor()
    assert.equal(await page.locator('.set-row', { hasText: 'Auditor' }).count(), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('server invitations, companies and trusted contacts are added on their own pages', async () => {
  const s = await start({ owner: 'op@example.test', edition: 'hosted' })
  try {
    const page = await s.person()
    await s.register(page, 'op@example.test')
    const at = (end) => page.waitForURL((u) => u.pathname.endsWith(end))
    const side = (label) => page.locator('.console-layout .sidebar .side-item', { hasText: label }).click()
    await s.menu(page, 'Admin console')

    // One person: back on the list, with the code above it and the row in it.
    await side('Invitations')
    assert.equal(await page.locator('#inv-label').count(), 0)
    await page.getByRole('button', { name: 'Invite someone' }).click()
    await at('/server/invites/new')
    await page.locator('.crumbs').getByRole('link', { name: 'Invitations' }).click()
    await at('/server/invites')
    await page.getByRole('button', { name: 'Invite someone' }).click()
    await page.fill('#inv-label', 'Rahul')
    await page.getByRole('button', { name: 'Create invitation' }).click()
    await at('/server/invites')
    await page.locator('.issued', { hasText: 'Invitation for Rahul' }).waitFor()
    await page.locator('tr', { hasText: 'Rahul' }).waitFor()

    // Many: the codes stay on the page until Done.
    await page.getByRole('button', { name: 'Invite many' }).click()
    await at('/server/invites/many')
    await page.fill('#bulk-people', 'asha@example.test, Asha\nravi@example.test, Ravi')
    await page.getByRole('button', { name: 'Invite 2' }).click()
    await page.locator('.bulk-codes li').nth(1).waitFor()
    await page.getByRole('button', { name: 'Done' }).click()
    await at('/server/invites')
    await page.locator('tr', { hasText: 'Asha' }).waitFor()

    // A company.
    await side('Tenants')
    await page.getByRole('button', { name: 'Invite a company' }).click()
    await at('/server/orgs/new')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await at('/server/orgs')

    // A trusted contact.
    await s.settings(page, 'Emergency access')
    await page.getByRole('button', { name: 'Add a trusted contact' }).click()
    await at('/settings/emergency/new')
    await page.locator('h1', { hasText: 'Add a trusted contact' }).waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await at('/settings/emergency')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
