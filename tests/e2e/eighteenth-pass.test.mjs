// Eighteenth pass of the hosted-server review (S1–S3): the browser extension on
// an account whose only second factor is a security key. It used up one of ten
// recovery codes at every unlock. The key is now asked for on the server's own
// page, in a tab, which is given the challenge and nothing else.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

import { chromium } from 'playwright-core'

import { ACCOUNT_PASSWORD, PASSWORD, start } from './helpers.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
const EXT = `${ROOT}apps/extension/dist/chrome-test`
const EMAIL = 'keyonly@example.test'
const KEY = { protocol: 'ctap2', transport: 'usb', hasResidentKey: false, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
const SHOTS = process.env.SHOTS

async function virtualKey(page, credentials = []) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: KEY })
  for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: { ...credential, rpId: 'localhost' } })
  return { credentials: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials }
}

/** An account with a security key and nothing else, and the extension connected
 *  to its server. Each test has its own: a sign-in address gets ten tries in
 *  fifteen minutes, and a key takes two. */
async function keyOnly(run) {
  execFileSync('node', [`${ROOT}apps/extension/scripts/build.mjs`, '--test'], { stdio: 'ignore' })
  const s = await start({ owner: EMAIL, edition: 'hosted' })
  let ctx
  try {
    const web = await s.person()
    const added = await virtualKey(web)
    await s.register(web, EMAIL)
    await s.settings(web, 'Security')
    await web.getByRole('button', { name: 'Add a passkey or security key' }).click()
    await web.fill('#key-pw', PASSWORD)
    await web.fill('#key-name', 'YubiKey 5')
    await web.locator('form:has(#key-name)').getByRole('button', { name: 'Continue' }).click()
    await web.waitForSelector('text=Save these now')
    const codes = await web.locator('section[aria-labelledby=s-keys] .codes li').allTextContents()
    let credentials = await added.credentials()
    assert.equal(credentials.length, 1)

    const exe = [process.env.EXT_CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p))
    ctx = await chromium.launchPersistentContext('', { ...(exe ? { executablePath: exe } : {}), headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] })
    const ours = (w) => w.url().endsWith('/background.js')
    const worker = ctx.serviceWorkers().find(ours) ?? await ctx.waitForEvent('serviceworker', { predicate: ours })
    for (let i = 0; i < 100 && !(await worker.evaluate(() => !!globalThis.chrome?.tabs)); i++) await new Promise((r) => setTimeout(r, 50))
    const popup = await ctx.newPage()
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`)
    await popup.fill('#server', s.base)
    await popup.getByRole('button', { name: 'Connect' }).click()
    await popup.waitForSelector('#email')

    /** Both passwords, then the key; the Vault tab, holding that key. */
    const askForKey = async (password) => {
      await popup.fill('#email', EMAIL)
      await popup.fill('#account-password', ACCOUNT_PASSWORD)
      await popup.fill('#password', password)
      await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
      await popup.getByRole('button', { name: 'Use my key', exact: true }).waitFor({ timeout: 30_000 })
      if (SHOTS) await popup.screenshot({ path: `${SHOTS}/popup-key.png` })
      const [tab] = await Promise.all([ctx.waitForEvent('page'), popup.getByRole('button', { name: 'Use my key', exact: true }).click()])
      const holder = await virtualKey(tab, credentials)
      return { tab, holder }
    }

    const codesLeft = async (expected) => assert.equal(await worker.evaluate(async (base) => {
      const { unlocked } = await chrome.storage.session.get('unlocked')
      return (await (await fetch(`${base}/api/auth/me`, { headers: { 'x-vault-auth': `Bearer ${unlocked.accessToken}` } })).json()).twoFactor.recoveryCodesLeft
    }, s.base), expected)
    await run({ s, popup, worker, codes, askForKey, codesLeft, keep: (c) => { credentials = c } })
    assert.deepEqual(s.errors, [])
  } finally { await ctx?.close(); await s.stop() }
}

test('S1 the extension unlocks with a security key, through a Vault tab, and spends no recovery code', () => keyOnly(async ({ popup, worker, askForKey, codesLeft, keep }) => {
  // The tab closed by hand: the popup says why nothing happened.
  {
    const { tab } = await askForKey(PASSWORD)
    await tab.close()
    await popup.waitForSelector('.alert:has-text("tab was closed")')
  }

  // A wrong master password shows after the key, in the tab and in the popup.
  {
    const { tab, holder } = await askForKey('not the master password')
    await tab.getByRole('button', { name: 'Use my key' }).click()
    await tab.waitForSelector('h1:has-text("still locked")', { timeout: 30_000 })
    await tab.getByText('Wrong master password.').waitFor()
    keep(await holder.credentials())
    await popup.waitForSelector('.alert:has-text("Wrong master password.")')
    await tab.close()
  }

  // The key unlocks it. The page saw the challenge, and nothing that was typed.
  {
    const { tab, holder } = await askForKey(PASSWORD)
    await tab.getByRole('button', { name: 'Use my key' }).waitFor()
    if (SHOTS) await tab.screenshot({ path: `${SHOTS}/tab.png` })
    const seen = await tab.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...sessionStorage, ...localStorage }) + location.href)
    for (const secret of [PASSWORD, ACCOUNT_PASSWORD, EMAIL]) assert.ok(!seen.includes(secret))
    const held = await worker.evaluate(async () => JSON.stringify([await chrome.storage.session.get(null), await chrome.storage.local.get(null)]))
    for (const secret of [PASSWORD, ACCOUNT_PASSWORD]) assert.ok(!held.includes(secret), 'what was typed waits in memory, not in storage')
    const closed = tab.waitForEvent('close', { timeout: 60_000 })
    await tab.getByRole('button', { name: 'Use my key' }).click()
    await closed
    await popup.waitForSelector('section[aria-label="All items"]', { timeout: 30_000 })
  }

  await codesLeft(10)
}))

test('S1, S3 cancelled from the popup; a recovery code comes with a warning, and a wrong one is called that', () => keyOnly(async ({ popup, codes, askForKey, codesLeft }) => {
  // Being asked for the key is a step, not an error, and no recovery code is asked for.
  {
    const { tab } = await askForKey(PASSWORD)
    assert.equal(new URL(tab.url()).pathname, '/app/extension-key')
    await tab.getByRole('button', { name: 'Use my key' }).waitFor()
    // Cancelled from the popup: the tab goes, the vault stays locked.
    await popup.bringToFront()
    await popup.waitForSelector('h1:has-text("Waiting for your key")')
    if (SHOTS) await popup.screenshot({ path: `${SHOTS}/popup-waiting.png` })
    await Promise.all([tab.waitForEvent('close'), popup.getByRole('button', { name: 'Cancel' }).click()])
    await popup.waitForSelector('h1:has-text("Unlock")')
    assert.equal(await popup.locator('.alert').count(), 0)
  }

  // A recovery code still works, with a warning first.
  await popup.fill('#email', EMAIL)
  await popup.fill('#account-password', ACCOUNT_PASSWORD)
  await popup.fill('#password', PASSWORD)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: 'Use a recovery code instead' }).click()
  await popup.getByText('Each recovery code works once').waitFor()
  if (SHOTS) await popup.screenshot({ path: `${SHOTS}/popup-recovery.png` })
  // A wrong code is called a wrong code, not a wrong password.
  await popup.fill('#code', 'AAAAA-AAAAA')
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.locator('.alert').waitFor()
  assert.doesNotMatch(await popup.locator('.alert').textContent(), /password/i)
  await popup.fill('#code', codes[0].trim())
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.waitForSelector('section[aria-label="All items"]', { timeout: 60_000 })
  await codesLeft(9)
}))

test('S2 the page the extension opens says so when nobody asked', async () => {
  const s = await start({ edition: 'hosted' })
  try {
    const page = await s.person({ width: 390, height: 800 })
    await page.goto(`${s.base}/app/extension-key`)
    await page.waitForSelector('h1:has-text("Nothing to do here")', { timeout: 15_000 })
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/alone.png` })
    await page.getByRole('link', { name: 'Open Vault' }).click()
    await page.waitForSelector('#email')
    assert.deepEqual(s.errors, [])
  } finally { await s.stop() }
})
