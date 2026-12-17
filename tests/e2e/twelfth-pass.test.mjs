// Twelfth pass of the hosted-server review (M1–M4): a person's own settings.
// A change on one device keeps what another changed meanwhile; travel mode's
// list cannot hide a vault without the warning; templates have pages of their
// own (tests/e2e/templates.test.mjs); the generator history is cleared only
// when asked twice.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('M1 two devices change different preferences, and neither undoes the other', async () => {
  const s = await start()
  try {
    const laptop = await s.person({ scheme: 'light' })
    await s.register(laptop, 'two@example.test')
    // The phone unlocks now, so what it holds is from before the laptop's change.
    const phone = await s.person({ scheme: 'light' })
    await phone.goto(`${s.base}/app/`)
    await s.unlock(phone, 'two@example.test')

    await s.settings(laptop, 'Preferences')
    await laptop.getByRole('radio', { name: 'Dark' }).click()
    await laptop.waitForSelector('text=Preferences saved', { state: 'attached' })

    // The phone changes something else: the laptop's dark theme stays.
    await s.settings(phone, 'Preferences')
    await phone.selectOption('#p-clip-seconds', '120')
    await phone.waitForSelector('text=Preferences saved', { state: 'attached' })
    await phone.waitForFunction(() => document.documentElement.dataset.theme === 'dark')

    // A third, fresh device sees both.
    const third = await s.person({ scheme: 'light' })
    await third.goto(`${s.base}/app/`)
    await s.unlock(third, 'two@example.test')
    await third.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
    await s.settings(third, 'Preferences')
    assert.equal(await third.inputValue('#p-clip-seconds'), '120')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('M2 while travel mode is on, which vaults travel cannot be changed', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'trip@example.test')
    await s.settings(page, 'Security')
    const card = page.locator('.travel-card')
    // Ticked once the server has it (a claim about every device), so one click, then its answer.
    await card.getByLabel('Safe for travel').first().click()
    await page.waitForSelector('text=Marked safe for travel', { state: 'attached' })
    await card.getByRole('button', { name: 'Turn on travel mode' }).click()
    await card.locator('.pill:has-text("On")').waitFor()
    assert.equal(await card.getByLabel('Safe for travel').first().isDisabled(), true)
    await card.locator('text=Which vaults travel can be changed once it is off').waitFor()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('M4 the generator history is cleared only after asking', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await s.register(page, 'gen@example.test')
    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'Shop')
    await page.getByRole('button', { name: 'Generate' }).click()
    await page.getByRole('button', { name: 'Use this password' }).click()
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Shop")')

    await s.settings(page, 'Preferences')
    await page.locator('.gen-history li').first().waitFor()
    await page.getByRole('button', { name: 'Clear history' }).click()
    await page.getByText('One not saved in an item yet cannot be found again.').waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await page.locator('.gen-history li').count(), 1)
    await page.getByRole('button', { name: 'Clear history' }).click()
    await page.getByRole('button', { name: 'Yes, clear it' }).click()
    await page.locator('.gen-history-empty').waitFor()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
