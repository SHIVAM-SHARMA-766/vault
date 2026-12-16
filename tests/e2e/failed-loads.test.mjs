// Product review, fifth pass (F1–F7): when something cannot be loaded, the
// screen says so and offers to try again. It never says "there is none", and
// never offers to save over, or back up, what it has not read.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const go = async (page, to) => {
  await page.evaluate((x) => { history.pushState(null, '', x); window.dispatchEvent(new Event('vault:navigate')) }, to)
}
const broken = (r) => (r.request().method() === 'GET'
  ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal","message":"x"}' }) : r.fallback())

test('a vault that cannot be loaded does not claim to be empty, and cannot be exported', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    await page.locator('.topbar .btn-primary').click()
    await page.fill('#f-name', 'Payroll')
    await page.locator('.editor-foot .btn-primary').click()
    await page.locator('.row-item', { hasText: 'Payroll' }).waitFor()

    await page.route('**/api/vault', broken)
    await page.reload()
    await s.unlock(page, 'owner@example.test')
    const failed = page.locator('.list .load-failed')
    await failed.waitFor()
    assert.match(await failed.innerText(), /Your vault could not be loaded/)
    assert.doesNotMatch(await failed.innerText(), /nothing was changed/)
    assert.equal(await page.getByText(/vault is empty/i).count(), 0)
    assert.equal(await page.getByText('Add your first item').count(), 0)

    await go(page, '/app/import-export')
    await page.locator('.load-failed').waitFor()
    assert.equal(await page.getByRole('button', { name: /^Export \d/ }).count(), 0, 'an empty file must not pass for a backup')
    assert.equal(await page.locator('.file-drop').count(), 0)

    await go(page, '/app/')
    await failed.waitFor()
    await page.unroute('**/api/vault', broken)
    await failed.getByRole('button', { name: 'Try again' }).click()
    await page.locator('.row-item', { hasText: 'Payroll' }).waitFor()
    assert.equal(await page.locator('.load-failed').count(), 0)
  } finally { await s.stop() }
})

test('every console page and settings card that fails to load says so and can be asked again', async () => {
  const s = await start({ edition: 'hosted' })
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    await page.route('**/api/admin/**', broken)
    const sections = ['overview', 'users', 'roles', 'orgs', 'invites', 'desk', 'audit', 'reports', 'website', 'system']
    for (const section of sections) {
      await go(page, `/app/console/server/${section}`)
      await page.locator('h1:visible').waitFor()
      await page.locator('.load-failed').first().waitFor()
      assert.equal(await page.locator('main .skeleton:visible').count(), 0, `${section} still looks as if it were loading`)
      assert.equal(await page.getByText('Loading…').count(), 0, `${section} says Loading`)
    }
    // Saving sends every template, so a set that did not load is not editable.
    await page.getByRole('tab', { name: 'Emails' }).click()
    await page.locator('.load-failed').waitFor()
    assert.equal(await page.locator('#tpl-subject').count(), 0)
    await page.unroute('**/api/admin/**', broken)
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.locator('#tpl-subject').waitFor()

    for (const path of ['activity', 'shares', 'sessions', 'auth/me', 'vault']) await page.route(`**/api/${path}`, broken)
    await go(page, '/app/settings/security')
    await page.locator('.load-failed').nth(4).waitFor()
    assert.equal(await page.locator('.travel-card .pill').count(), 0, 'travel mode may be on')
    for (const lie of ['No links yet.', 'Nothing recorded yet.', 'Set an account password']) {
      assert.equal(await page.getByText(lie).count(), 0, `"${lie}" is not known to be true`)
    }
  } finally { await s.stop() }
})

test('long addresses and links wrap, and messages stay clear of a phone’s buttons', async () => {
  const s = await start({ edition: 'hosted', env: { DEV_MAIL: '1' } })
  try {
    const page = await s.person({ width: 390, height: 844 })
    const email = 'asha.krishnamurthy-venkataraman.finance@subsidiary.example.test'
    await s.register(page, 'owner@example.test')
    await s.setRegistration(true)
    const asha = await s.person({ width: 390, height: 844 })
    await s.register(asha, email)
    await go(asha, '/app/support/new')
    await asha.fill('#t-subject', 'x'.repeat(130))
    await asha.getByText('That is the limit of 120 characters').waitFor()
    await asha.fill('#t-message', `https://example.test/${'y'.repeat(120)}`)
    await asha.getByRole('button', { name: 'Send', exact: true }).click()
    const toast = asha.locator('.toast')
    await toast.waitFor()
    assert.ok((await toast.boundingBox()).y < 200, 'a message covers the bottom of the screen')
    await asha.locator('.bubble').waitFor()

    // Nothing with text may end past the right edge, even where it is cut off.
    const past = (p, sel) => p.evaluate((q) => [...document.querySelectorAll(q)].filter((e) => {
      const r = document.createRange(); r.selectNodeContents(e)
      return [...r.getClientRects()].some((b) => b.right > innerWidth)
    }).map((e) => e.textContent.slice(0, 30)), sel)
    assert.deepEqual(await past(asha, '.bubble p'), [])
    await go(page, '/app/console/server/users')
    await page.getByRole('button', { name: `Open ${email}` }).click()
    await page.locator('.admin-detail .pill-row').waitFor()
    assert.deepEqual(await past(page, 'h1, .crumbs li'), [])
    await go(page, '/app/console/server/desk')
    await page.locator('.link-strong').first().click()
    await page.locator('.bubble').waitFor()
    assert.deepEqual(await past(page, 'h1, .crumbs li, .bubble p, .desk-side p'), [])
  } finally { await s.stop() }
})

test('a big vault on a phone keeps its filters, cuts long names cleanly, and shows what a search finds', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    await go(page, '/app/import-export')
    const items = Array.from({ length: 40 }, (_, i) => ({ type: 1, name: i ? `Service ${i}` : `A name ${'that goes on '.repeat(12)}`, login: { username: `u${i}`, password: 'the same one 9!' } }))
    await page.setInputFiles('.file-drop input', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ encrypted: false, folders: [], items })) })
    await page.getByRole('button', { name: 'Import 40 items' }).click()
    await page.getByRole('link', { name: 'Go to the vault' }).click()
    await page.locator('.row-item').nth(39).waitFor()
    assert.deepEqual((await page.locator('.row-title').allInnerTexts()).slice(1, 12), Array.from({ length: 11 }, (_, i) => `Service ${i + 1}`))
    await page.setViewportSize({ width: 390, height: 844 })
    const chips = await page.locator('.filter-chips').boundingBox(), rows = await page.locator('.rows').boundingBox()
    assert.ok(chips.height >= 30, `the filters are ${chips.height}px tall`)
    assert.ok(rows.y >= chips.y + chips.height - 1, 'the list starts under the filters')
    assert.equal(await page.locator('.row-title').first().evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow), 'ellipsis')

    await page.locator('.row-item').first().click()
    const note = page.locator('.health-issues')
    const icon = await note.locator('svg').boundingBox(), text = await note.locator('li').first().boundingBox()
    assert.ok(icon.x < text.x && Math.abs(icon.y - text.y) < 12, 'the warning sits beside its icon')
    await page.fill('.search input', 'Service 39')
    await page.locator('.row-item', { hasText: 'Service 39' }).waitFor()
    assert.equal(await page.locator('.row-item:visible').count(), 1)
  } finally { await s.stop() }
})
