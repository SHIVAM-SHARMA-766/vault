// Twentieth pass of the hosted-server review (U1–U2): the extension's popup.
// Cards, notes and everything that is not a login were listed as "—" with
// nothing to press. Each item now opens on a page of its own. A copied password
// stays on the clipboard, and the popup says so.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

import { chromium } from 'playwright-core'

import { ACCOUNT_PASSWORD, PASSWORD, start } from './helpers.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
const EXT = `${ROOT}apps/extension/dist/chrome-test`
const EMAIL = 'popup@example.test'
const SHOTS = process.env.SHOTS

test('U1–U2 every item opens in the popup: masked until shown, copied field by field', async () => {
  execFileSync('node', [`${ROOT}apps/extension/scripts/build.mjs`, '--test'], { stdio: 'ignore' })
  const s = await start({ owner: EMAIL, edition: 'hosted' })
  let ctx
  try {
    const web = await s.person()
    await s.register(web, EMAIL)
    const add = async (type, name, fields) => {
      await web.click('.topbar .btn-primary')
      if (type !== 'login') await web.selectOption('#f-type', type)
      await web.fill('#f-name', name)
      for (const [label, value] of Object.entries(fields)) await web.locator('.editor-body').getByLabel(label, { exact: true }).fill(value)
      await web.click('.editor-foot .btn-primary')
      await web.waitForSelector(`.detail h2:has-text("${name}")`)
    }
    await add('card', 'Travel card', { 'Name on card': 'A Person', 'Card number': '4111111111111111', 'Security code': '739' })
    await add('note', 'Door codes', { Notes: 'Front: 4417\nBack: 9920' })
    await add('login', 'Forum', { 'Username or email': 'me@example.com', Password: 'Forum-pass-1!' })

    const exe = [process.env.EXT_CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p))
    ctx = await chromium.launchPersistentContext('', { ...(exe ? { executablePath: exe } : {}), headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] })
    const ours = (w) => w.url().endsWith('/background.js')
    const worker = ctx.serviceWorkers().find(ours) ?? await ctx.waitForEvent('serviceworker', { predicate: ours })
    for (let i = 0; i < 100 && !(await worker.evaluate(() => !!globalThis.chrome?.tabs)); i++) await new Promise((r) => setTimeout(r, 50))
    const popup = await ctx.newPage()
    popup.on('pageerror', (e) => s.errors.push(String(e)))
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`)
    await popup.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async (t) => { window.copied.push(t) } })
    const last = () => popup.evaluate(() => window.copied.at(-1))
    await popup.fill('#server', s.base)
    await popup.getByRole('button', { name: 'Connect' }).click()
    await popup.fill('#email', EMAIL)
    await popup.fill('#account-password', ACCOUNT_PASSWORD)
    await popup.fill('#password', PASSWORD)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    const all = popup.locator('section[aria-label="All items"]')
    await all.locator('.row').first().waitFor({ timeout: 60_000 })

    // The list says what each thing is, as the web app does.
    await all.locator('.row', { hasText: 'Travel card' }).getByText('Visa •••• 1111').waitFor()
    await all.locator('.row', { hasText: 'Door codes' }).getByText('Secure note').waitFor()
    if (SHOTS) await popup.screenshot({ path: `${SHOTS}/list.png` })

    // A card: masked, and the number is not in the page until it is shown.
    await popup.getByRole('button', { name: 'Open Travel card' }).click()
    await popup.getByRole('heading', { name: 'Travel card' }).waitFor()
    await popup.getByText('A Person').waitFor()
    assert.ok(!(await popup.content()).includes('4111111111111111'))
    await popup.getByRole('button', { name: 'Copy Card number' }).click()
    await popup.getByText('Card number copied. It stays on the clipboard until you copy something else.').waitFor()
    assert.equal(await last(), '4111111111111111')
    if (SHOTS) await popup.screenshot({ path: `${SHOTS}/card.png` })
    await popup.getByRole('button', { name: 'Show Security code' }).click()
    await popup.getByText('739', { exact: true }).waitFor()
    await popup.getByRole('button', { name: 'Hide Security code' }).click()
    assert.equal(await popup.getByText('739', { exact: true }).count(), 0)

    // Back to the list as it was, search included; a note is readable.
    await popup.getByRole('button', { name: '← Back' }).click()
    await popup.fill('.search', 'secure note')
    await popup.getByRole('button', { name: 'Open Door codes' }).click()
    await popup.getByText('Front: 4417').waitFor()
    await popup.getByRole('button', { name: '← Back' }).click()
    assert.equal(await popup.inputValue('.search'), 'secure note')
    await popup.fill('.search', '')

    // From the list too, a copied password says that it stays.
    await popup.getByRole('button', { name: 'Copy password for Forum' }).click()
    await popup.getByText('Password copied. It stays on the clipboard').waitFor()
    assert.equal(await last(), 'Forum-pass-1!')
    const wide = await popup.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.equal(wide, 0)
    assert.deepEqual(s.errors, [])
  } finally { await ctx?.close(); await s.stop() }
})
