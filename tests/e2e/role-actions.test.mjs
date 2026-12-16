// Product review R2: staff are offered only what their role may do. What the
// server would refuse (changing an account of equal rank, giving a role,
// sending a staff invitation again) is not on the page at all.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('an admin, support and a viewer see no action the server would refuse', async () => {
  const s = await start({ edition: 'hosted' })
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    const people = {}
    for (const n of ['ada', 'amir', 'sam', 'vera', 'uma']) { people[n] = await s.person(); await s.register(people[n], `${n}@example.test`) }
    const side = (page, label) => page.locator('.console-layout .sidebar .side-item', { hasText: label })
    const open = async (page, who) => { await page.getByRole('button', { name: `Open ${who}@example.test` }).click(); await page.waitForSelector('.admin-detail .detail-facts') }
    const shut = async (page) => { await page.getByRole('link', { name: 'All users' }).click(); await page.locator('.admin-detail').waitFor({ state: 'detached' }) }

    await s.menu(owner, 'Admin console')
    await side(owner, 'Users').click()
    for (const [who, role] of [['ada', 'admin'], ['amir', 'admin'], ['sam', 'support'], ['vera', 'viewer']]) {
      await open(owner, who)
      await owner.selectOption('.admin-detail select[aria-label="Role"]', role)
      await owner.getByRole('button', { name: 'Change role' }).click()
      await owner.getByRole('button', { name: 'Change role' }).waitFor({ state: 'detached' })
      await shut(owner)
    }
    // An invitation to join as staff, which only an owner may send again.
    await side(owner, 'Invitations').click()
    await owner.getByRole('button', { name: 'Invite someone' }).click()
    await owner.fill('#inv-label', 'New admin'); await owner.selectOption('#inv-role', 'admin')
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    await owner.getByRole('button', { name: 'Send the invitation for New admin again' }).waitFor()
    const asked = await fetch(`${s.base}/api/desk/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'access', name: 'Vikram', email: 'vikram@example.test', message: 'Joining the team' }) })
    assert.ok(asked.ok, `access request: ${asked.status}`)

    const refused = []
    const enter = async (who) => {
      const page = people[who]
      page.on('response', (r) => { if (r.status() === 403) refused.push(`${who}: ${r.request().method()} ${new URL(r.url()).pathname}`) })
      await page.reload(); await s.unlock(page, `${who}@example.test`); await s.menu(page, 'Admin console')
      return page
    }

    // An admin changes a plain user, but not another admin or an owner.
    const ada = await enter('ada')
    await side(ada, 'Users').click()
    await open(ada, 'uma')
    await ada.locator('.admin-detail').getByRole('button', { name: 'Disable', exact: true }).waitFor()
    await shut(ada)
    for (const [who, why] of [['amir', /Only an owner can change an admin/], ['owner', /cannot be changed from the console/]]) {
      await open(ada, who)
      assert.match(await ada.locator('.panel-readonly').textContent(), why)
      for (const name of ['Edit label', 'Sign out everywhere', 'Disable', 'Delete account']) assert.equal(await ada.locator('.admin-detail').getByRole('button', { name, exact: true }).count(), 0, `${who}: ${name}`)
      await shut(ada)
      assert.equal(await ada.getByLabel(`Select ${who}@example.test`).isDisabled(), true)
    }
    await open(ada, 'sam')
    await ada.locator('.admin-detail .plain-list li', { hasText: 'Changed role' }).waitFor()
    await shut(ada)
    await side(ada, 'Invitations').click()
    await ada.locator('tr', { hasText: 'New admin' }).waitFor()
    assert.equal(await ada.getByRole('button', { name: 'Send the invitation for New admin again' }).count(), 0)

    // Support approves an access request without being offered a role to give.
    const sam = await enter('sam')
    await side(sam, 'Invitations').click()
    await sam.locator('tr', { hasText: 'New admin' }).waitFor()
    await side(sam, 'Service desk').click()
    await sam.getByRole('button', { name: /Vikram/ }).click()
    await sam.getByRole('button', { name: 'Approve and invite' }).waitFor()
    assert.equal(await sam.locator('#d-role').count(), 0)
    await sam.getByRole('button', { name: 'Approve and invite' }).click()
    await sam.waitForSelector('.desk-side .recovery-key code')

    // A viewer is not asked to finish a setup they cannot change.
    const vera = await enter('vera')
    await vera.waitForSelector('.stats')
    await vera.waitForTimeout(800)
    assert.equal(await vera.locator('.admin-checklist').count(), 0)

    assert.deepEqual(refused, [])
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
