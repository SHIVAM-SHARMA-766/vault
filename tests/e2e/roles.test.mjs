// The Roles page (product review R1): every staff role, what it may do from
// the server's permission table, who holds it; and it is hidden from roles
// that cannot see accounts.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('the owner sees each role, what it may do, and who holds it; support does not see the page', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    const sam = await s.person()
    await s.register(sam, 'sam@example.test')

    await s.menu(owner, 'Admin console')
    const side = (page, label) => page.locator('.console-layout .sidebar .side-item', { hasText: label })
    // Make Sam support, from the account's page, which now explains the role.
    await side(owner, 'Users').click()
    await owner.getByRole('button', { name: 'Open sam@example.test' }).click()
    await owner.selectOption('.admin-detail select[aria-label="Role"]', 'support')
    await owner.getByRole('button', { name: 'Change role' }).click()
    await owner.waitForSelector('text=Role set to Support', { state: 'attached' })
    await owner.locator('.admin-detail .role-help').getByRole('link', { name: 'What each role may do' }).click()

    await owner.waitForSelector('.role-grid')
    const cards = owner.locator('.role-card')
    assert.deepEqual(await cards.locator('h2').allTextContents(), ['Owner', 'Admin', 'Support', 'Marketing', 'Viewer', 'User'])
    assert.match(await owner.locator('.role-card', { hasText: 'Support' }).textContent(), /1 person/)
    assert.match(await owner.locator('.role-card', { hasText: 'Owner' }).textContent(), /ADMIN_EMAILS/)

    // The matrix: support answers tickets but cannot see accounts; an admin cannot change roles.
    const row = (label) => owner.locator('.role-matrix tr', { hasText: label })
    const yes = async (label) => (await row(label).locator('td').evaluateAll((tds) => tds.map((td) => td.querySelector('.matrix-yes') ? 'Y' : '-'))).join('')
    assert.equal(await yes('Answer, assign and close tickets'), 'YYY--', 'owner, admin, support')
    assert.equal(await yes('Give and take away staff roles'), 'Y----', 'owner only')
    assert.equal(await yes('See accounts and organizations'), 'YY--Y', 'owner, admin, viewer')

    // From a role to its people.
    await owner.locator('.role-card', { hasText: 'Support' }).getByRole('button', { name: 'See who' }).click()
    await owner.waitForSelector('.users-table')
    assert.equal(await owner.inputValue('select[aria-label="Role"]'), 'support')
    assert.deepEqual(await owner.locator('.users-table .acct-name').allTextContents(), ['sam@example.test'])

    // Support works the desk and invitations; the roles page is not theirs.
    await sam.reload()
    await s.unlock(sam, 'sam@example.test')
    await s.menu(sam, 'Admin console')
    await side(sam, 'Service desk').waitFor()
    assert.equal(await side(sam, 'Roles').count(), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
