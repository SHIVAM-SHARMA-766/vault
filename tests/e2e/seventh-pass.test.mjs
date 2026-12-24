// Seventh review pass, in the browser: a vault left open renews its session
// once and survives a dropped connection; emergency access shows everything an
// item holds and can be stopped, declined or left; support replies reach the bell.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { start } from './helpers.mjs'

const card = (p) => p.locator('section[aria-labelledby="s-emergency"]')
const theirs = (p) => p.locator('section[aria-labelledby="s-trusted-by"]')

test('a vault left open renews its session once, and a dropped connection does not lock it', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await page.clock.install()
    await s.register(page, 'owner@example.test')
    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'Half typed')

    let renewals = 0
    let offline = true
    await page.route('**/api/auth/refresh', async (route) => {
      renewals++
      if (offline) return route.abort('connectionfailed')
      await new Promise((r) => setTimeout(r, 400))
      return route.continue()
    })
    // Past the renewal time, and the bell's minute is up: it asks at once.
    await page.clock.fastForward('14:10')
    const tried = async (n) => {
      for (let i = 0; i < 100 && renewals < n; i++) await new Promise((r) => setTimeout(r, 50))
      assert.ok(renewals >= n, `renewal ${n} was tried`)
    }
    await tried(1)
    await page.clock.runFor(2000)
    await tried(2)
    await page.waitForTimeout(300)
    assert.equal(await page.inputValue('#f-name'), 'Half typed', 'still open, with what was being typed')

    // Back online: the save and the bell ask together, and one renewal serves both.
    offline = false
    renewals = 0
    await page.evaluate(() => { document.querySelector('.editor-foot .btn-primary').click(); document.querySelector('.bell').click() })
    await page.waitForSelector('.detail h2:has-text("Half typed")')
    assert.equal(renewals, 1)
    await page.unroute('**/api/auth/refresh')

    // A server that says the session is over does lock it.
    await page.route('**/api/auth/refresh', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized","message":"Sign in again."}' }))
    await page.clock.fastForward('14:10')
    await page.waitForSelector('#password')
    assert.deepEqual(s.errors.filter((e) => !/ERR_CONNECTION_FAILED/.test(e)), [])
  } finally { await s.stop() }
})

test('emergency access: told by the bell, everything in an item is shown, and it can be stopped and left', async () => {
  const s = await start()
  try {
    const asha = await s.person()
    await s.register(asha, 'asha@example.test')
    await asha.click('.topbar .btn-primary')
    await asha.fill('#f-name', 'Health insurance')
    await asha.fill('#f-username', 'asha-policy')
    await asha.setInputFiles('input[type=file]', { name: 'policy.txt', mimeType: 'text/plain', buffer: Buffer.from('Policy 42') })
    await asha.waitForSelector('text=policy.txt')
    await asha.click('.editor-foot .btn-primary')
    await asha.waitForSelector('.detail h2:has-text("Health insurance")')
    const ravi = await s.person({ width: 390, height: 844 })
    await s.register(ravi, 'ravi@example.test')

    const invite = async () => {
      await s.settings(asha, 'Emergency access')
      await asha.getByRole('button', { name: 'Add a trusted contact' }).click()
      await asha.fill('#em-email', 'ravi@example.test')
      await asha.fill('#em-label', 'Ravi')
      await asha.fill('#em-from', 'Asha')
      await asha.getByRole('button', { name: 'Add trusted contact' }).click()
      await card(asha).locator('.device-row', { hasText: 'Ravi' }).waitFor()
    }
    const bell = async (page, words) => {
      await page.getByRole('button', { name: /^Notifications/ }).click()
      await page.locator('.notes-pop .note', { hasText: words }).first().click()
      await card(page).waitFor()
    }
    const fresh = async (page, email) => { await page.reload(); await s.unlock(page, email) }

    await invite()
    await fresh(ravi, 'ravi@example.test')
    await bell(ravi, 'Asha asks you to be their trusted contact')
    await theirs(ravi).getByRole('button', { name: 'Decline Asha' }).click()
    await ravi.waitForSelector('text=Declined. They have been told.')

    await fresh(asha, 'asha@example.test')
    await bell(asha, 'Ravi is no longer your trusted contact')
    await invite()
    await fresh(ravi, 'ravi@example.test')
    await s.settings(ravi, 'Emergency access')
    await theirs(ravi).getByRole('button', { name: 'Accept' }).click()
    await ravi.waitForSelector('text=Waiting for them to confirm you')
    await fresh(asha, 'asha@example.test')
    await bell(asha, 'Ravi agreed to be your trusted contact')
    await card(asha).getByRole('button', { name: 'Confirm…' }).click()
    await asha.getByRole('button', { name: 'It matches — confirm' }).click()
    await asha.waitForSelector('text=Ravi can now request access')
    await fresh(ravi, 'ravi@example.test')
    await bell(ravi, 'You are now a trusted contact for Asha')
    await ravi.getByRole('button', { name: 'Request access' }).click()
    await ravi.getByRole('button', { name: 'Yes, request it' }).click()
    await ravi.waitForSelector('text=unless they reject it')
    await fresh(asha, 'asha@example.test')
    await bell(asha, 'Your trusted contact Ravi asked for emergency access')
    await asha.getByRole('button', { name: 'Approve now' }).click()
    await asha.getByRole('button', { name: 'Yes, give access now' }).click()
    await card(asha).getByRole('button', { name: 'Stop access' }).waitFor()

    await fresh(ravi, 'ravi@example.test')
    await bell(ravi, 'their vault is open to you')
    await theirs(ravi).getByRole('link', { name: 'Open (read only)' }).click()
    await ravi.locator('.emergency-entry summary', { hasText: 'Health insurance' }).click()
    const [file] = await Promise.all([ravi.waitForEvent('download'), ravi.getByRole('button', { name: 'Download policy.txt' }).click()])
    assert.equal(readFileSync(await file.path(), 'utf8'), 'Policy 42')
    assert.equal(await ravi.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a phone')
    if (process.env.SHOTS) { await ravi.screenshot({ path: `${process.env.SHOTS}/open-phone.png`, fullPage: true }); await asha.screenshot({ path: `${process.env.SHOTS}/owner.png`, fullPage: true }) }
    // The vault left to Ravi is a page of its own, with its own address.
    assert.match(new URL(ravi.url()).pathname, /^\/app\/settings\/emergency\/vault\//)

    await card(asha).getByRole('button', { name: 'Stop access' }).click()
    await asha.waitForSelector('text=Ravi can no longer see your vault')
    await fresh(ravi, 'ravi@example.test')
    await bell(ravi, 'Asha ended your emergency access')
    assert.equal(await theirs(ravi).getByRole('link', { name: 'Open (read only)' }).count(), 0)
    await theirs(ravi).getByRole('button', { name: 'Stop being a contact for Asha' }).click()
    if (process.env.SHOTS) await ravi.screenshot({ path: `${process.env.SHOTS}/leave-phone.png`, fullPage: true })
    await ravi.getByRole('button', { name: 'Yes, leave' }).click()
    await ravi.waitForSelector('text=Done. They have been told.')
    await fresh(asha, 'asha@example.test')
    await s.settings(asha, 'Emergency access')
    await asha.getByText('No trusted contacts yet', { exact: true }).waitFor()
    assert.deepEqual(s.errors, [])
  } finally { await s.stop() }
})

test('a support reply reaches the bell, closing asks first, and a lost invitation is replaced', async () => {
  const s = await start()
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    const member = await s.person()
    await member.goto(`${s.base}/app/`)
    const asked = await member.evaluate(() => fetch('/api/desk/requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'access', name: 'Riya', email: 'riya@example.test' }) }).then((r) => r.status))
    assert.equal(asked, 201)
    await s.register(member, 'member@example.test')
    await s.menu(member, 'Help & support')
    await member.getByRole('button', { name: 'New request' }).first().click()
    await member.fill('#t-subject', 'Import stops')
    await member.fill('#t-message', 'Halfway')
    await member.getByRole('button', { name: 'Send' }).click()
    await member.waitForSelector('.thread')

    await s.menu(owner, 'Admin console')
    await owner.locator('.sidebar .side-item', { hasText: 'Service desk' }).click()
    await owner.getByRole('button', { name: 'Import stops' }).click()
    await owner.fill('textarea[aria-label="Reply"]', 'Which file was it?')
    await owner.getByRole('button', { name: 'Send reply' }).click()
    await owner.locator('.bubble-staff', { hasText: 'Which file was it?' }).waitFor()
    await owner.getByRole('button', { name: 'Queue' }).click()
    await owner.getByRole('button', { name: 'Access request from Riya' }).click()
    await owner.getByRole('button', { name: 'Approve and invite' }).click()
    await owner.getByRole('button', { name: 'Send a new invitation' }).waitFor()
    if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/desk.png`, fullPage: true })
    const first = await owner.textContent('.recovery-key code')
    await owner.getByRole('button', { name: 'Send a new invitation' }).click()
    await owner.waitForFunction((was) => document.querySelector('.recovery-key code').textContent !== was, first)

    await member.reload(); await s.unlock(member, 'member@example.test')
    await member.getByRole('button', { name: /^Notifications/ }).click()
    await member.locator('.notes-pop .note', { hasText: 'You have a reply to your support request' }).click()
    await member.locator('.ticket-row', { hasText: 'Import stops' }).click()
    await member.getByRole('button', { name: 'Close request' }).click()
    if (process.env.SHOTS) await member.screenshot({ path: `${process.env.SHOTS}/close.png`, fullPage: true })
    await member.getByRole('button', { name: 'Yes, close it' }).click()
    await member.waitForSelector('text=This request is closed')
    assert.deepEqual(s.errors, [])
  } finally { await s.stop() }
})
