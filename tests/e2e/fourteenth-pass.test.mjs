// Fourteenth pass of the hosted-server review (O1–O4): Emergency access.
// Your trusted contacts and the people who trust you are two cards; an
// invitation says what accepting means; approving early asks first; a vault
// left to you opens on a page of its own, with an address that survives an
// unlock, and says so plainly once it is closed again.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const mine = (p) => p.locator('section[aria-labelledby="s-emergency"]')
const theirs = (p) => p.locator('section[aria-labelledby="s-trusted-by"]')

test('O1–O4 emergency access: two cards, a clear invitation, an asked-for early approval, a page for the vault', async () => {
  const s = await start()
  try {
    const asha = await s.person()
    await s.register(asha, 'asha@example.test')
    await asha.click('.topbar .btn-primary')
    await asha.fill('#f-name', 'Bank of Pune')
    await asha.fill('#f-password', 'Zq8!vN3#pL6@wR1x')
    await asha.click('.editor-foot .btn-primary')
    await asha.waitForSelector('.detail h2:has-text("Bank of Pune")')
    const ravi = await s.person()
    await s.register(ravi, 'ravi@example.test')

    await s.settings(asha, 'Emergency access')
    await theirs(asha).getByText('Nobody has named you yet', { exact: true }).waitFor()
    await asha.getByRole('button', { name: 'Add a trusted contact' }).click()
    await asha.fill('#em-email', 'ravi@example.test')
    await asha.fill('#em-label', 'Ravi')
    await asha.fill('#em-from', 'Asha')
    await asha.selectOption('#em-wait', '3')
    await asha.getByRole('button', { name: 'Add trusted contact' }).click()
    await mine(asha).locator('.device-row', { hasText: 'Ravi' }).waitFor()

    // O1 O4: Ravi's invitation is in its own card, and says what accepting means.
    await s.settings(ravi, 'Emergency access')
    await mine(ravi).getByText('No trusted contacts yet', { exact: true }).waitFor()
    const invite = theirs(ravi).locator('.device-row', { hasText: 'Asha' })
    await invite.getByText('it opens 3 days later unless they reject it').waitFor()
    await invite.getByRole('button', { name: 'Accept' }).click()
    await ravi.waitForSelector('text=Waiting for them to confirm you')
    await theirs(ravi).locator('.fingerprint code').waitFor()

    await asha.reload(); await s.unlock(asha, 'asha@example.test'); await s.settings(asha, 'Emergency access')
    await mine(asha).getByRole('button', { name: 'Confirm…' }).click()
    await asha.waitForSelector('text=shown on their own Emergency access page')
    await asha.getByRole('button', { name: 'It matches — confirm' }).click()
    await asha.waitForSelector('text=Ravi can now request access')

    await ravi.reload(); await s.unlock(ravi, 'ravi@example.test'); await s.settings(ravi, 'Emergency access')
    await theirs(ravi).getByRole('button', { name: 'Request access' }).click()
    await ravi.getByRole('button', { name: 'Yes, request it' }).click()
    await ravi.waitForSelector('text=unless they reject it')

    // O3: approving early asks first, and says it cannot be taken back.
    await asha.reload(); await s.unlock(asha, 'asha@example.test'); await s.settings(asha, 'Emergency access')
    await mine(asha).getByRole('button', { name: 'Approve now' }).click()
    await asha.waitForSelector('text=Let Ravi read your whole vault now')
    await asha.getByRole('button', { name: 'Cancel' }).click()
    await mine(asha).getByText('Has requested access').waitFor()
    await mine(asha).getByRole('button', { name: 'Approve now' }).click()
    await asha.getByRole('button', { name: 'Yes, give access now' }).click()
    await asha.waitForSelector('text=Access approved')

    // O2: the vault opens on a page of its own, which an unlock returns to.
    await ravi.reload(); await s.unlock(ravi, 'ravi@example.test'); await s.settings(ravi, 'Emergency access')
    await theirs(ravi).getByRole('link', { name: 'Open (read only)' }).click()
    await ravi.waitForSelector('h1:has-text("A vault left to you")')
    await ravi.waitForSelector('.emergency-view h2:has-text("Asha\'s vault")')
    await ravi.locator('.emergency-entry summary', { hasText: 'Bank of Pune' }).waitFor()
    const at = new URL(ravi.url()).pathname
    assert.match(at, /^\/app\/settings\/emergency\/vault\/[\w-]+$/)
    await ravi.reload(); await s.unlock(ravi, 'ravi@example.test')
    assert.equal(new URL(ravi.url()).pathname, at)
    await ravi.locator('.emergency-entry summary', { hasText: 'Bank of Pune' }).waitFor()

    // Closed again: the same address says so, and leads back.
    await mine(asha).getByRole('button', { name: 'Stop access' }).click()
    await asha.waitForSelector('text=Ravi can no longer see your vault')
    await ravi.reload(); await s.unlock(ravi, 'ravi@example.test')
    await ravi.waitForSelector('text=Access to this vault is not open.')
    assert.equal(await ravi.locator('.emergency-entry').count(), 0)
    await ravi.getByRole('button', { name: 'Emergency access' }).first().click()
    await theirs(ravi).getByText('They rejected your request, or ended your access').waitFor()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
