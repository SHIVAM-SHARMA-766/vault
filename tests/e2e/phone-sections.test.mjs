// Product review P1: on a phone the open section's chip is in view, the vault's
// top bar fits with a search wide enough to use, and lists stack instead of
// running off the side.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('a phone shows where you are and scrolls nothing sideways', async () => {
  const s = await start({ owner: 'op@example.test', edition: 'hosted' })
  try {
    const op = await s.person()
    await s.register(op, 'op@example.test')
    await fetch(`${s.base}/api/desk/requests`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'access', name: 'Vikram Mehta', email: 'vikram@example.com', message: 'Joining the platform team' }),
    })
    await op.setViewportSize({ width: 390, height: 844 })
    const go = async (to) => {
      await op.evaluate((x) => { history.pushState(null, '', x); window.dispatchEvent(new Event('vault:navigate')) }, to)
    }
    // The chip of the open section lies inside its strip, wholly.
    const inView = async (label) => {
      await op.locator('.filter-chips [aria-current="page"]', { hasText: label }).waitFor()
      const ok = await op.evaluate(() => {
        const chip = document.querySelector('.filter-chips [aria-current="page"]')
        const c = chip.getBoundingClientRect(), b = chip.parentElement.getBoundingClientRect()
        return c.left >= b.left - 1 && c.right <= b.right + 1
      })
      assert.ok(ok, `${label} is off screen in its own strip`)
    }
    const fits = async (what) => {
      const over = await op.evaluate(() => [
        document.documentElement.scrollWidth - innerWidth,
        ...[...document.querySelectorAll('.table-wrap')].map((t) => t.scrollWidth - t.clientWidth),
      ])
      assert.ok(over.every((n) => n <= 1), `${what} scrolls sideways: ${over}`)
    }

    for (const [id, label] of [['overview', 'Overview'], ['invites', 'Invitations'], ['desk', 'Service desk'], ['audit', 'Audit log'], ['system', 'System']]) {
      await go(`/app/console/server/${id}`)
      await inView(label)
    }
    await go('/app/settings/emergency')
    await inView('Emergency')

    // Lists: each row a card, with every cell named.
    await go('/app/console/server/desk')
    await op.getByRole('button', { name: 'Access request from Vikram Mehta' }).waitFor()
    await fits('Service desk')
    assert.ok(await op.locator('td[data-label="Assigned to"]').isVisible())
    await go('/app/console/server/invites')
    await op.getByRole('button', { name: 'Invite someone' }).click()
    await op.fill('#inv-label', 'Someone with quite a long name, on the platform team')
    await op.getByRole('button', { name: 'Create invitation' }).click()
    await op.locator('td[data-label="Expires"]').waitFor()
    await fits('Invitations')
    await go('/app/console/server/roles')
    await op.locator('.role-matrix .matrix-label').first().waitFor()
    await fits('Roles')
    await go('/app/console/server/overview')
    await op.locator('.chart-table summary').click()
    await op.locator('.chart-table td').first().waitFor()
    await fits('Overview')
    await go('/app/console/server/users')
    await op.locator('.users-table .acct-name').waitFor()
    const name = await op.locator('.users-table .acct-name').evaluate((e) => [e.textContent, e.scrollWidth - e.clientWidth])
    assert.match(name[0], /op@example\.test/)
    assert.ok(name[1] <= 1, 'the address is cut off')

    // The vault. On a phone the workspace switch gives way to the account
    // menu, which names both places (UI/UX plan B1).
    await go('/app/')
    await op.locator('.topbar .search input').waitFor()
    assert.equal(await op.locator('.workspace-switch').isVisible(), false)
    await fits('The vault')
    assert.ok((await op.locator('.topbar .search input').boundingBox()).width > 300, 'search is too narrow to use')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
