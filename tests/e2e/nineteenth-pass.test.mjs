// Nineteenth pass of the hosted-server review (T1–T3): the extension inside
// pages. A save that failed looked like one that worked, and the password was
// gone; "Show password" counted as signing in, so half a password was offered
// for saving; a login that could not be filled said nothing.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'

import { chromium } from 'playwright-core'

import { ACCOUNT_PASSWORD, PASSWORD, start } from './helpers.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
const EXT = `${ROOT}apps/extension/dist/chrome-test`
const EMAIL = 'inpage@example.test'
const SHOTS = process.env.SHOTS

// A page that stays where it is after signing in, as many do.
const PAGE = `<!doctype html><title>Sign in</title>
<form id="f">
  <label>Email <input id="user" name="email" type="email" autocomplete="username"></label>
  <label>Password <input id="pass" name="password" type="password" autocomplete="current-password"></label>
  <button type="button" id="show">Show password</button>
  <button id="go">Sign in</button>
</form>
<script>
  document.getElementById('show').onclick = () => {}
  document.getElementById('f').onsubmit = (e) => { e.preventDefault() }
</script>`

test('T1–T3 inside pages: a failed save says so and can be tried again, only signing in offers one, and a failed fill explains itself', async () => {
  execFileSync('node', [`${ROOT}apps/extension/scripts/build.mjs`, '--test'], { stdio: 'ignore' })
  // To fail the background's requests, Playwright has to see them.
  process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1'
  const s = await start({ owner: EMAIL, edition: 'hosted' })
  const site = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE) })
  await new Promise((r) => site.listen(0, '127.0.0.1', r))
  const LOGIN = `http://127.0.0.1:${site.address().port}/login`
  let ctx
  try {
    const web = await s.person()
    await s.register(web, EMAIL)

    const exe = [process.env.EXT_CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p))
    ctx = await chromium.launchPersistentContext('', { ...(exe ? { executablePath: exe } : {}), headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] })
    const ours = (w) => w.url().endsWith('/background.js')
    const worker = ctx.serviceWorkers().find(ours) ?? await ctx.waitForEvent('serviceworker', { predicate: ours })
    for (let i = 0; i < 100 && !(await worker.evaluate(() => !!globalThis.chrome?.tabs)); i++) await new Promise((r) => setTimeout(r, 50))
    const popup = await ctx.newPage()
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`)
    await popup.fill('#server', s.base)
    await popup.getByRole('button', { name: 'Connect' }).click()
    await popup.fill('#email', EMAIL)
    await popup.fill('#account-password', ACCOUNT_PASSWORD)
    await popup.fill('#password', PASSWORD)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    await popup.waitForSelector('section[aria-label="All items"]', { timeout: 60_000 })
    await popup.getByLabel('Show Vault in login fields and offer to save passwords').click()
    await popup.waitForSelector('text=Works on every site')
    const items = () => popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'items' })).result.items)

    // T2: showing the password, half typed, is not signing in.
    const page = await ctx.newPage()
    await page.goto(LOGIN)
    await page.locator('vault-inline').waitFor({ state: 'attached' })
    await page.fill('#user', 'me@example.test')
    await page.fill('#pass', 'Half-a-pass')
    await page.click('#show')
    await page.waitForTimeout(2500)
    const bar = page.getByRole('dialog', { name: 'Vault' })
    assert.equal(await bar.count(), 0, 'nothing is offered before signing in')

    // T1: the server refuses the save. The box stays and says so.
    let refuse = true, refused = 0
    await ctx.route('**/api/vault/entries/*', (route) => {
      if (!refuse || route.request().method() !== 'PUT') return route.continue()
      refused++
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal"}' })
    })
    await page.fill('#pass', 'Whole-password-77!')
    await page.click('#go')
    await bar.getByText('Save this login to Vault?').waitFor()
    await bar.getByRole('button', { name: 'Save', exact: true }).click()
    await bar.getByText('Something went wrong on the server').waitFor()
    assert.equal(refused, 1)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/save-failed.png` })
    assert.equal((await items()).length, 0)

    // Tried again, it is saved, once, and says that too.
    refuse = false
    await bar.getByRole('button', { name: 'Try again' }).click()
    await bar.getByText('Saved to Vault.').waitFor()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/saved.png` })
    await bar.waitFor({ state: 'detached' })
    const saved = await items()
    assert.equal(saved.length, 1)
    const password = await popup.evaluate(async (id) => (await chrome.runtime.sendMessage({ type: 'reveal', id, field: 'password' })).result.value, saved[0].id)
    assert.equal(password, 'Whole-password-77!')

    // Locked before answering: it says why, and does not claim to have saved.
    await page.fill('#pass', 'Changed-password-88!')
    await page.click('#go')
    await bar.getByText('Update the password for').waitFor()
    await popup.getByRole('button', { name: 'Lock' }).click()
    await popup.waitForSelector('h1:has-text("Unlock")')
    await bar.getByRole('button', { name: 'Update', exact: true }).click()
    await bar.getByText('Vault is locked, so this was not saved').waitFor()
    assert.equal(await bar.getByRole('button', { name: 'Try again' }).count(), 0)
    await bar.getByRole('button', { name: 'Close' }).click()
    await bar.waitFor({ state: 'detached' })

    // T3: a login that cannot be filled (the form went read-only) says so.
    await popup.fill('#email', EMAIL)
    await popup.fill('#account-password', ACCOUNT_PASSWORD)
    await popup.fill('#password', PASSWORD)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    await popup.waitForSelector('section[aria-label="All items"]', { timeout: 60_000 })
    await page.bringToFront()
    await page.click('#user')
    await page.locator('vault-inline button.icon').click()
    const row = page.getByRole('menuitem', { name: /127\.0\.0\.1/ })
    await row.waitFor()
    await page.evaluate(() => { for (const i of document.querySelectorAll('input')) i.readOnly = true })
    await row.click()
    await page.getByText('No login form was found on this page.').waitFor()
    assert.deepEqual(s.errors, [])
  } finally { await ctx?.close(); site.close(); await s.stop() }
})
