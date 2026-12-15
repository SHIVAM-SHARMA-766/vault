// The service desk queue (product review S2): views as visible chips with
// counts, an Assigned to me view, search, and who each ticket is with. Also
// guards the invitations filter: both sets of chips must show on a desktop.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('the desk queue shows its views, finds tickets, and says who has each', async () => {
  const s = await start()
  try {
    const a = await s.person({ width: 1440, height: 900 })
    await s.register(a, 'owner@example.test')
    for (const [i, n, e] of [[1, 'Vikram Mehta', 'vikram@example.com'], [2, 'Riya Sen', 'riya@example.com']]) {
      const r = await fetch(`${s.base}/api/desk/requests`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${i}` }, body: JSON.stringify({ kind: 'access', name: n, email: e, message: 'Joining Monday' }) })
      assert.equal(r.status, 201)
    }
    await s.menu(a, 'Admin console')
    await a.locator('.console-layout .sidebar .side-item', { hasText: 'Service desk' }).click()
    const chip = (label) => a.locator('.desk-filters .chip', { hasText: label })
    assert.equal(await chip('Needs attention').isVisible(), true, 'the views show on a desktop')
    assert.equal(await chip('Needs attention').locator('.chip-count').textContent(), '2')

    await a.locator('tr', { hasText: 'Vikram' }).click()
    await a.getByRole('button', { name: 'Assign to me' }).click()
    await a.waitForSelector('text=Assigned to you')
    await a.getByRole('button', { name: 'Queue' }).click()
    // The queue reloads on the way back.
    await a.locator('tr', { hasText: 'Vikram' }).locator('td', { hasText: /^You$/ }).waitFor()
    assert.equal(await a.locator('tr', { hasText: 'Riya' }).locator('td').nth(4).textContent(), 'Unassigned')

    await chip('Assigned to me').click()
    assert.equal(await a.locator('tbody tr').count(), 1)
    await chip('All').click()
    await a.fill('input[aria-label="Search tickets"]', 'riya')
    assert.deepEqual(await a.locator('tbody tr td:nth-child(4)').allTextContents(), ['Riya Sen'])
    await a.fill('input[aria-label="Search tickets"]', '#1')
    assert.match(await a.locator('tbody tr').first().textContent(), /Vikram/)
    await a.fill('input[aria-label="Search tickets"]', 'nobody-at-all')
    await a.waitForSelector('text=No ticket matches')

    // The invitations filter shows too, once there is an invitation.
    await a.locator('.console-layout .sidebar .side-item', { hasText: 'Invitations' }).click()
    await a.getByRole('button', { name: 'Invite someone' }).click()
    await a.fill('#inv-label', 'Rahul — laptop')
    await a.getByRole('button', { name: 'Create invitation' }).click()
    await a.waitForSelector('.issued')
    assert.equal(await a.locator('.invite-filter .chip', { hasText: 'Active' }).isVisible(), true)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
