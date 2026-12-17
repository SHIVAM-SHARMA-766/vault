// Fifteenth pass of the hosted-server review (P1–P4): vaults and folders.
// A vault cannot take a name another vault, or Personal, already has, and a
// folder cannot take its sibling's; vaults wear the vault's lock, not the
// folder icon; an empty folder or vault says so and how to fill it, not that
// a search found nothing; the home pane beside an empty vault knows the
// account is not new.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

async function add(page, name) {
  await page.click('.topbar .btn-primary')
  await page.fill('#f-name', name)
  await page.click('.editor-foot .btn-primary')
  await page.waitForSelector(`.detail h2:has-text("${name}")`)
}
const pane = (p) => p.locator('.pane-step')

test('P1–P4 vault and folder names stay apart, vaults look like vaults, an empty one says how to fill it', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'dev@example.test')
    await add(page, 'Gmail')

    // P1: vaults.
    await page.getByRole('button', { name: 'New vault' }).click()
    await page.fill('#fd-name', 'Work')
    await pane(page).getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('text=Vault “Work” created')
    // P3: the new vault is empty, and says how to fill it.
    await page.waitForSelector('h3:has-text("The vault “Work” is empty")')
    // P4: the home pane beside it knows the account is not new.
    await page.waitForSelector('.home-head p:has-text("“Work” is empty.")')
    assert.equal(await page.getByRole('button', { name: 'Add your first item' }).count(), 0)
    await page.getByRole('button', { name: 'New vault' }).click()
    await page.fill('#fd-name', 'Family')
    await pane(page).getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('text=Vault “Family” created')
    for (const taken of ['Personal', ' work ']) {
      await page.locator('.vault-row', { hasText: 'Family' }).hover()
      await page.getByRole('button', { name: 'Rename vault Family' }).click()
      await page.fill('#fd-name', taken)
      await pane(page).getByRole('button', { name: 'Save' }).click()
      await page.waitForSelector('[role="alert"]:has-text("A vault with that name already exists.")')
      await pane(page).getByRole('button', { name: 'Cancel' }).click()
    }
    assert.deepEqual(await page.locator('.vault-row .side-item span').allTextContents(), ['Family', 'Work'])
    // Renaming to its own name, in other letters, is fine.
    await page.locator('.vault-row', { hasText: 'Family' }).hover()
    await page.getByRole('button', { name: 'Rename vault Family' }).click()
    await page.fill('#fd-name', 'FAMILY')
    await pane(page).getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('text=Vault renamed')

    // P2: every vault wears the same lock as Personal, not a folder.
    const icon = (name) => page.locator('.vault-switch .side-item', { hasText: name }).locator('svg').innerHTML()
    assert.equal(await icon('Work'), await icon('Personal'))

    // P1: folders, beside each other.
    await page.getByRole('button', { name: 'All vaults' }).click()
    await page.getByRole('button', { name: 'New folder', exact: true }).click()
    await page.fill('#fd-name', 'Finance')
    await pane(page).getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('text=Folder created')
    // P3: the new folder is empty, and says how to fill it.
    await page.waitForSelector('h3:has-text("“Finance” is empty")')
    await page.getByRole('button', { name: 'New folder', exact: true }).click()
    await page.fill('#fd-name', 'finance')
    await pane(page).getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('[role="alert"]:has-text("A folder with that name already exists.")')
    await pane(page).getByRole('button', { name: 'Cancel' }).click()
    // Inside it, the same name is another place and is allowed.
    await page.getByRole('button', { name: 'New folder inside Finance' }).click()
    await page.fill('#fd-name', 'Finance')
    await pane(page).getByRole('button', { name: 'Save' }).click()
    await page.waitForSelector('h3:has-text("“Finance / Finance” is empty")')

    // An item made in the empty folder goes into it.
    await page.locator('.folder-item', { hasText: 'Finance' }).first().locator('.side-item').click()
    await page.getByRole('button', { name: 'Add an item' }).click()
    await page.fill('#f-name', 'Bank')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Bank")')
    await page.waitForSelector('.row-item:has-text("Bank")')
    // A search that finds nothing still says so, not that the folder is empty.
    await page.fill('input[aria-label="Search vault"]', 'zzz')
    await page.waitForSelector('text=No items in this view match')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
