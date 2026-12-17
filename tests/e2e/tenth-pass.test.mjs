// The tenth review pass, through the real client and API: running the server.
// Actions that cannot be taken back lightly are asked once more, "Needs
// attention" opens the accounts it counted, and the person an action is about
// can see that it happened.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { start } from './helpers.mjs'

const shots = process.env.SHOTS
const shoot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }) }
const side = (page, label) => page.locator('.console-layout .sidebar .side-item', { hasText: label })

test('staff actions are asked once more, and the person they are about can see them', async () => {
  const s = await start({ env: { DEV_MAIL: '1' } })
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    const asha = await s.person()
    await s.register(asha, 'asha@example.test')
    const ben = await s.person()
    await s.register(ben, 'ben@example.test')

    await s.menu(owner, 'Admin console')
    await side(owner, 'Users').click()
    await owner.getByRole('button', { name: 'Open asha@example.test' }).click()
    const role = owner.locator('.admin-detail select[aria-label="Role"]')
    // Picked by mistake: nothing happens until it is confirmed.
    await role.selectOption('admin')
    await owner.waitForSelector('text=Change asha@example.test from User to Admin?')
    await shoot(owner, 'role')
    await owner.locator('.detail-facts').getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await role.inputValue(), 'user')
    await role.selectOption('viewer')
    await owner.getByRole('button', { name: 'Change role' }).click()
    await owner.waitForSelector('text=Role set to Viewer', { state: 'attached' })

    // Staff without two-factor: the owner and Asha, and not Ben.
    await side(owner, 'Overview').click()
    const item = owner.locator('.attention', { hasText: 'Staff without two-factor sign-in' })
    assert.equal(await item.locator('.attention-count').textContent(), '2')
    await item.getByRole('button', { name: 'Review' }).click()
    await owner.waitForSelector('.users-table')
    assert.deepEqual((await owner.locator('.users-table .acct-name').allTextContents()).map((x) => x.replace('You', '')).sort(), ['asha@example.test', 'owner@example.test'])
    await shoot(owner, 'review')

    // Disabled and enabled again.
    await owner.getByRole('button', { name: 'Open asha@example.test' }).click()
    await owner.getByRole('button', { name: 'Disable', exact: true }).click()
    await owner.getByRole('button', { name: 'Yes, disable' }).click()
    await owner.getByRole('button', { name: 'Enable', exact: true }).click()
    await owner.getByRole('button', { name: 'Disable', exact: true }).waitFor()

    const mail = await (await fetch(`${s.base}/__dev/outbox`)).text()
    assert.match(mail, /Your account was disabled by the people who run the Vault server/)
    await asha.goto(`${s.base}/app/`)
    await s.unlock(asha, 'asha@example.test')
    await s.settings(asha, 'Security')
    await asha.waitForSelector('text=An administrator disabled your account')
    await asha.waitForSelector('text=An administrator changed your role on this server')
    await shoot(asha, 'activity')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('opening registration is asked once more; invitations say who, and are revoked after a question', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    await s.menu(owner, 'Admin console')
    await side(owner, 'Overview').click()
    // The setup wizard opens on a new server.
    const radio = (name) => owner.getByRole('radio', { name, exact: true })
    if (!(await radio('Open').isVisible().catch(() => false))) {
      await owner.evaluate(() => localStorage.setItem('vault.setup-wizard.done', '1'))
      await owner.reload(); await s.unlock(owner, 'owner@example.test')
    }
    await radio('Open').waitFor()
    await radio('Open').click()
    await owner.waitForSelector('text=Open registration?')
    await shoot(owner, 'open')
    await owner.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await radio('Open').getAttribute('aria-checked'), 'false')
    await radio('Invite only').click()
    await owner.waitForSelector('text=Registration is now invite', { state: 'attached' })

    await side(owner, 'Invitations').click()
    await owner.getByRole('button', { name: 'Invite someone' }).click()
    await owner.fill('#inv-label', 'Cara')
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    const row = owner.locator('table tr', { hasText: 'Cara' })
    await row.waitFor()
    assert.match(await row.textContent(), /by owner@example\.test/)
    await owner.getByRole('button', { name: 'Revoke the invitation for Cara' }).click()
    await shoot(owner, 'revoke')
    await owner.getByRole('button', { name: 'Yes, revoke' }).click()
    await row.waitFor({ state: 'detached' })

    // The download holds what the page shows.
    await side(owner, 'Audit log').click()
    await owner.selectOption('select[aria-label="Action"]', 'invite.delete')
    await owner.waitForFunction(() => document.querySelectorAll('table.data tbody tr').length === 1)
    const [csv] = await Promise.all([owner.waitForEvent('download'), owner.getByRole('button', { name: 'CSV' }).click()])
    const lines = readFileSync(await csv.path(), 'utf8').split('\r\n')
    assert.equal(lines.length, 2)
    assert.match(lines[1], /invite\.delete.*Cara/)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('a changed email template is kept with the others', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    await s.menu(owner, 'Admin console')
    const open = async () => { await side(owner, 'System').click(); await owner.getByRole('tab', { name: 'Emails' }).click(); await owner.waitForSelector('#tpl-kind') }
    await open()
    for (const kind of ['verify', 'accountReset']) {
      await owner.selectOption('#tpl-kind', kind)
      await owner.fill('#tpl-subject', `Ours: ${kind}`)
      await owner.locator('form[aria-labelledby=sys-templates]').getByRole('button', { name: 'Save' }).click()
      await owner.waitForFunction((k) => document.querySelector(`#tpl-kind option[value=${k}]`)?.textContent.includes('(changed)'), kind)
    }
    await side(owner, 'Users').click()
    await open()
    for (const kind of ['verify', 'accountReset']) {
      await owner.selectOption('#tpl-kind', kind)
      await owner.waitForFunction((v) => document.querySelector('#tpl-subject').value === v, `Ours: ${kind}`, { timeout: 5_000 })
    }
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
