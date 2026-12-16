// The ninth review pass, through the real client and API: the ways into an
// account, for the people the usual path forgets. Someone with only a
// security key, someone who mistypes while adding a secret key, and someone
// whose request for a vault was turned down.

import test from 'node:test'
import assert from 'node:assert/strict'

import { ACCOUNT_PASSWORD, PASSWORD, start } from './helpers.mjs'

const NEW_PASSWORD = 'quiet-Harbor-Violet-58-lamp'

async function virtualKey(page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'usb', hasResidentKey: false, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
}

test('with only a security key: new recovery codes, recovery and deleting the account all work', async () => {
  const s = await start()
  try {
    // Someone else owns the server: its only owner cannot be deleted.
    await s.register(await s.person(), 'owner@example.test')
    const page = await s.person()
    await virtualKey(page)
    const recoveryKey = await s.register(page, 'onlykey@example.test')
    await s.settings(page, 'Security')
    await page.getByRole('button', { name: 'Add a passkey or security key' }).click()
    await page.fill('#key-pw', PASSWORD)
    await page.fill('#key-name', 'Blue key')
    await page.locator('form:has(#key-name)').getByRole('button', { name: 'Continue' }).click()
    await page.waitForSelector('.codes', { timeout: 60_000 })
    const first = await page.locator('.codes code').allTextContents()

    // Shown once, so the page is not left before they are saved.
    await page.locator('.sidebar .side-item', { hasText: 'Account' }).first().click()
    await page.waitForSelector('text=Save your recovery codes first', { state: 'attached' })
    assert.equal(await page.locator('.codes li').count(), 10)
    await page.getByLabel('I have saved these recovery codes somewhere safe.').check()
    await page.getByRole('button', { name: 'Done' }).click()

    // New codes, proved with the key: the code field stays empty.
    const card = page.locator('section[aria-labelledby=s-codes]')
    await card.locator('.pill:has-text("10 left")').waitFor()
    await card.getByRole('button', { name: 'New recovery codes' }).click()
    await page.fill('#rc-pw', PASSWORD)
    await card.getByRole('button', { name: 'Issue new codes' }).click()
    await page.waitForFunction((old) => { const c = document.querySelector('.codes code'); return c && c.textContent !== old }, first[0], { timeout: 60_000 })
    await page.getByLabel('I have saved these recovery codes somewhere safe.').check()
    await page.getByRole('button', { name: 'Done' }).click()

    // Removing the only factor says what that means.
    await page.getByRole('button', { name: 'Remove Blue key' }).click()
    await page.waitForSelector('text=This is your only second factor')
    await page.locator('section[aria-labelledby=s-keys]').getByRole('button', { name: 'Cancel' }).click()

    // Forgotten master password: the recovery key, then the security key.
    await s.menu(page, 'Sign out of this device')
    await page.getByRole('button', { name: 'Other ways to sign in' }).click()
    await page.getByRole('button', { name: /Use my recovery key/ }).click()
    await page.fill('#rc-email', 'onlykey@example.test')
    await page.fill('#rc-key', recoveryKey)
    await page.getByRole('button', { name: 'Open my vault' }).click()
    await page.getByRole('button', { name: 'Use my key' }).click({ timeout: 60_000 })
    await page.waitForSelector('#rc-new', { timeout: 60_000 })
    await page.fill('#rc-new', NEW_PASSWORD)
    await page.fill('#rc-confirm', NEW_PASSWORD)
    await page.click('button[type=submit]')
    await page.waitForSelector('.topbar', { timeout: 60_000 })

    await s.settings(page, 'Account')
    await page.getByRole('button', { name: 'Delete my account…' }).click()
    await page.fill('#del-pw', NEW_PASSWORD)
    await page.fill('#del-confirm', 'DELETE')
    await page.getByRole('button', { name: 'Delete my account permanently' }).click()
    // The key is asked for and accepted, and the account is gone.
    await page.waitForSelector('#account-password', { timeout: 60_000 })
    assert.deepEqual(s.errors.filter((e) => !/401|403|409/.test(e)), [])
  } finally { await s.stop() }
})

test('a wrong master password while adding a secret key leaves no key behind', async () => {
  const email = 'slip@example.test'
  const s = await start({ owner: email })
  try {
    const page = await s.person()
    await s.register(page, email)
    await s.settings(page, 'Account')
    await page.getByRole('button', { name: 'Add a secret key' }).click()
    await page.fill('#sk-password', 'not my master password')
    const form = page.locator('form[aria-labelledby="s-secret"]')
    await form.getByRole('button', { name: 'Add a secret key' }).click()
    await page.waitForSelector('text=The master password is wrong.', { timeout: 60_000 })
    await page.goto(`${s.base}/app/`)
    await s.unlock(page, email)
    await page.waitForSelector('.topbar', { timeout: 60_000 })
  } finally { await s.stop() }
})

test('a request for a vault that is turned down says so, and can be made again', async () => {
  const s = await start({ env: { DEV_MAIL: '1' } })
  try {
    const owner = await s.person()
    await s.register(owner, 'owner@example.test')
    await s.setRegistration(false)
    const ravi = await s.person()
    await ravi.goto(`${s.base}/app/`)
    await ravi.getByRole('button', { name: 'Create an account' }).click()
    await ravi.fill('#su-email', 'ravi@example.test')
    await ravi.getByRole('button', { name: 'Send me a code' }).click()
    const early = await s.codeFor('ravi@example.test')
    await ravi.getByRole('button', { name: 'send a new code' }).click()
    await ravi.waitForSelector('text=A new code is on its way')
    const codes = async () => (await (await fetch(`${s.base}/__dev/outbox`)).json()).filter((m) => m.to === 'ravi@example.test' && /sign-up code/.test(m.subject))
    for (let i = 0; i < 40 && (await codes()).length < 2; i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal((await codes()).length, 2)
    assert.ok(early)
    await ravi.fill('#su-code', await s.codeFor('ravi@example.test'))
    await ravi.fill('#su-pw', ACCOUNT_PASSWORD)
    await ravi.fill('#su-confirm', ACCOUNT_PASSWORD)
    await ravi.getByRole('button', { name: 'Create my account' }).click()
    await ravi.fill('#vr-note', 'Ravi')
    await ravi.getByRole('button', { name: 'Send a request for a vault' }).click()
    await ravi.waitForSelector('text=Your request was sent')

    await owner.goto(`${s.base}/app/console/server/invites`)
    await s.unlock(owner, 'owner@example.test')
    await owner.locator('.vault-request:has-text("ravi@example.test")').getByRole('button', { name: 'Decline' }).click()
    await owner.waitForSelector('text=Request declined', { state: 'attached' })

    await ravi.getByRole('button', { name: 'Check again' }).click()
    await ravi.waitForSelector('text=Your last request was turned down')
    await ravi.fill('#vr-note', 'Ravi Iyer, finance')
    await ravi.getByRole('button', { name: 'Send a request for a vault' }).click()
    await ravi.waitForSelector('text=Your request was sent')
    assert.equal(await ravi.locator('text=turned down').count(), 0)
  } finally { await s.stop() }
})
