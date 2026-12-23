// UI/UX plan, section G (docs/UI-UX-PLAN.md): organizations and sharing,
// seen from the receiving end. G2 waiting to be confirmed, the fingerprint
// to read out is in the organization's own card and recovery is folded
// away; G3 a view-only shared item offers no Edit or Delete.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const orgs = async (s, p) => { await s.menu(p, 'Organizations'); await p.waitForSelector('h1:has-text("My organizations")') }

test('G2 G3: waiting with the fingerprint at hand; a view-only item without Edit or Delete', async () => {
  const s = await start({ owner: 'alice@example.test' })
  try {
    const alice = await s.person()
    await s.register(alice, 'alice@example.test')
    await s.setRegistration(true)
    const bob = await s.person()
    await s.register(bob, 'bob@example.test')
    await orgs(s, alice)
    await alice.getByRole('button', { name: /^(New organization|Create your company)$/ }).click()
    await alice.fill('#o-name', 'Acme')
    await alice.getByRole('button', { name: 'Create', exact: true }).click()
    await alice.waitForSelector('#ork-title'); await alice.getByLabel('I have stored it somewhere safe').check(); await alice.getByRole('button', { name: 'Done' }).click()
    await alice.waitForSelector('.console-org .crumbs-admin li:has-text("Acme")')
    await s.manage(alice, 'Acme', 'Collections'); await s.newCollection(alice, 'Finance')
    await s.manage(alice, 'Acme', 'Members')
    await alice.getByRole('button', { name: 'Invite someone' }).click()
    await alice.fill('input[aria-label="Email to invite"]', 'bob@example.test')
    await alice.fill('input[aria-label="Name for this member"]', 'Bob')
    await alice.getByRole('button', { name: 'Invite', exact: true }).click()

    // G2
    await orgs(s, bob)
    await bob.getByRole('button', { name: 'Accept' }).click()
    await bob.waitForSelector('text=An admin must confirm you')
    const card = bob.locator('.org-card', { hasText: 'Acme' })
    assert.match(await card.locator('.fingerprint code').textContent(), /^[0-9a-f]{4}( [0-9a-f]{4}){7}$/)
    assert.equal(await bob.locator('#o-fp').count(), 0, 'no second fingerprint card while waiting')
    assert.equal(await card.getByRole('button', { name: /Recover with the recovery key/ }).isVisible(), false, 'recovery is folded away')
    assert.equal(await card.locator('details.org-more summary').textContent(), 'If every owner is locked out')

    await alice.reload(); await s.unlock(alice, 'alice@example.test')
    await s.manage(alice, 'Acme', 'Members')
    await alice.locator('.device-row', { hasText: 'Bob' }).getByRole('button', { name: 'Confirm…' }).click()
    await alice.getByRole('button', { name: 'It matches — confirm' }).click()
    await alice.waitForSelector('text=Bob confirmed', { state: 'attached' })
    await s.manage(alice, 'Acme', 'Collections'); await s.openCollection(alice, 'Finance')
    await alice.selectOption('select[aria-label="Member"]', { label: 'Bob' })
    await alice.getByRole('button', { name: 'Give access' }).click()
    await alice.waitForSelector('.entity-people li:has-text("Bob")')
    await s.menu(alice, 'Vault')
    await alice.click('.topbar .btn-primary'); await alice.fill('#f-name', 'Bank portal'); await alice.fill('#f-password', 'Zq8!vN3#pL6@wR1x-long-enough')
    await alice.click('.editor-foot .btn-primary'); await alice.waitForSelector('.detail h2:has-text("Bank portal")')
    await alice.getByRole('button', { name: 'Share', exact: true }).click()
    await alice.selectOption('select[aria-label="Collection"]', { label: 'Acme / Finance' })
    await alice.getByRole('button', { name: 'Move to collection' }).click()
    await alice.waitForSelector('.badge-shared:has-text("Acme / Finance")')

    // G3
    await bob.reload(); await s.unlock(bob, 'bob@example.test')
    await s.menu(bob, 'Vault')
    await bob.locator('.row-item', { hasText: 'Bank portal' }).click()
    await bob.waitForSelector('.detail .badge:has-text("View only")')
    const actions = bob.locator('.detail-actions')
    assert.equal(await actions.getByRole('button', { name: 'Edit' }).count(), 0)
    assert.equal(await actions.getByRole('button', { name: 'Delete' }).count(), 0)
    // A member's organizations page still has the fingerprint card.
    await orgs(s, bob)
    await bob.waitForSelector('#o-fp')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
