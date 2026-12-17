// Thirteenth pass of the hosted-server review (N1–N4): Password health and
// the vault's home. "All issues" lists what the sidebar counts; a device on
// the local network is not an unencrypted site; an expired card is on the
// home pane. (N2, the date a password last changed, is in packages/core's
// health tests.) N5: a setting changed just before a lock is saved.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

async function add(page, { name, type = 'login', password, url, fields = {} }) {
  await page.click('.topbar .btn-primary')
  if (type !== 'login') await page.selectOption('#f-type', type)
  await page.fill('#f-name', name)
  if (password) await page.fill('#f-password', password)
  if (url) await page.fill('#f-url', url)
  for (const [k, v] of Object.entries(fields)) await page.fill(`#f-${k}`, v)
  await page.click('.editor-foot .btn-primary')
  await page.waitForSelector(`.detail h2:has-text("${name}")`)
}

test('N1 N3 N4 health lists what it counts, leaves the local network alone, and home names what expired', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'health@example.test')
    await add(page, { name: 'Old forum', password: 'password1', url: 'https://forum.example.com' })
    await add(page, { name: 'GitHub', password: 'Zq8!vN3#pL6@wR1x-long', url: 'https://github.com' })
    await add(page, { name: 'Home NAS', password: 'Kq2!mB7#tR9@yW4z-long', url: 'http://172.20.0.2' })
    await add(page, { name: 'Old card', type: 'card', fields: { expiry: '0120' } })

    // The sidebar counts two: the weak password and the expired card.
    const side = page.locator('.sidebar').getByRole('button', { name: /^Password health/ })
    await side.locator('.side-count:has-text("2")').waitFor()
    await side.click()
    await page.waitForSelector('.list-head h1:has-text("Password health")')
    const rows = async () => (await page.locator('.row-title').allTextContents()).sort()
    assert.deepEqual(await rows(), ['Old card', 'Old forum'])
    assert.equal(await page.locator('.list-head .muted').textContent(), '2')
    // GitHub only could use a one-time code: under its own chip.
    await page.locator('.health-chips').getByRole('button', { name: /^2FA available/ }).click()
    assert.deepEqual(await rows(), ['GitHub'])
    // The NAS on a private address is not an unencrypted site.
    assert.equal(await page.locator('.health-chips').getByRole('button', { name: /^Unencrypted site/ }).isDisabled(), true)

    // Home names the expired card and opens the list.
    await page.locator('.sidebar').getByRole('button', { name: /^All items/ }).click()
    await page.keyboard.press('Escape')
    await page.waitForSelector('.home')
    await page.locator('.expiry-nudge:has-text("1 expired")').click()
    await page.waitForSelector('.list-head h1:has-text("Password health")')
    assert.deepEqual(await rows(), ['Old card', 'Old forum'])
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('N1 with nothing to fix, the empty list points to the logins that could use one-time codes', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'twofa@example.test')
    await add(page, { name: 'GitHub', password: 'Zq8!vN3#pL6@wR1x-long', url: 'https://github.com' })
    await page.locator('.sidebar').getByRole('button', { name: /^Password health/ }).click()
    await page.waitForSelector('.empty h3:has-text("No issues")')
    await page.getByRole('button', { name: '1 login could use one-time codes' }).click()
    await page.waitForSelector('.row-title:has-text("GitHub")')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('N5 a setting changed a moment before the vault locks is still saved', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'dev@example.test')
    await add(page, { name: 'Bank', password: 'Zq8!vN3#pL6@wR1x-long-enough' })
    // Locked before the save reached the server; it finishes all the same.
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/prefs') && r.request().method() === 'PUT')
    await page.getByRole('button', { name: 'Compact rows' }).click()
    await page.waitForSelector('.rows-compact')
    await page.keyboard.press('l')
    await page.waitForSelector('#unlock-password, input[type="password"]')
    assert.ok((await saved).ok())
    await s.unlock(page, 'dev@example.test')
    await page.waitForSelector('.rows-compact')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
