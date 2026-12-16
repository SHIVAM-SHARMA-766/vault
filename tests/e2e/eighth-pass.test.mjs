// The eighth review pass, through the real client and API: what an export, a
// backup and a share link carry (and say they do not), and the company page.

import test from 'node:test'
import assert from 'node:assert/strict'

import { PASSWORD, start } from './helpers.mjs'

const EXPORT_PASSWORD = 'an export password here'

async function add(page, name, fill = async () => {}) {
  await page.click('.topbar .btn-primary')
  await fill()
  await page.fill('#f-name', name)
  await page.click('.editor-foot .btn-primary')
  await page.waitForSelector(`.detail h2:has-text("${name}")`)
}
const login = (page, password) => () => page.fill('#f-password', password)
const side = (page, label) => page.locator('.vault-switch .side-item', { hasText: label }).first()
const names = (page) => page.locator('.row-item .row-name').allTextContents()
const open = async (page, name) => { await page.locator('.row-item', { hasText: name }).first().click(); await page.waitForSelector(`.detail h2:has-text("${name}")`) }

async function newVault(page, name) {
  await page.getByRole('button', { name: 'New vault' }).click()
  await page.fill('#fd-name', name)
  await page.click('.pane-step .btn-primary')
  await side(page, name).waitFor()
}

async function saved(page, click) {
  const [file] = await Promise.all([page.waitForEvent('download'), click()])
  return { name: file.suggestedFilename(), buffer: Buffer.concat(await (await file.createReadStream()).toArray()) }
}
const pick = (page, f) => page.setInputFiles('.file-drop input', { name: f.name, mimeType: 'application/json', buffer: f.buffer })

test('an export keeps vaults, links between items and same-named cards; imported items can be edited', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'mira@example.test')
    await newVault(page, 'Work')
    await add(page, 'Deploy key', login(page, 'violet-Tractor-Mango-41'))
    await add(page, 'Web server', async () => {
      await page.fill('#f-password', 'amber-Lantern-Cello-19')
      await page.fill('#f-related', 'Deploy')
      await page.locator('.related-matches button', { hasText: 'Deploy key' }).click()
    })
    await side(page, 'Personal').click()
    // Two notes with one name are two notes.
    for (const text of ['Blue house: 4417', 'Red house: 9023']) {
      await add(page, 'Alarm codes', async () => { await page.selectOption('#f-type', 'note'); await page.fill('#f-notes', text) })
    }

    await s.menu(page, 'Import & export')
    await page.fill('#ex-pw', EXPORT_PASSWORD)
    await page.fill('#ex-confirm', EXPORT_PASSWORD)
    const file = await saved(page, () => page.getByRole('button', { name: 'Export 4 items' }).click())

    // Here again: every one is the item it was.
    await pick(page, file)
    await page.fill('#imp-pw', EXPORT_PASSWORD)
    await page.getByRole('button', { name: 'Open export' }).click()
    await page.waitForSelector('text=— 4 found')
    await page.getByRole('button', { name: 'Cancel' }).click()

    const other = await s.person()
    await s.register(other, 'noor@example.test')
    await s.menu(other, 'Import & export')
    await pick(other, file)
    await other.fill('#imp-pw', EXPORT_PASSWORD)
    await other.getByRole('button', { name: 'Open export' }).click()
    assert.equal(await other.locator('#tr-vault option:checked').textContent(), 'The vaults they were in')
    await other.waitForSelector('text=Work is not here yet and will be created')
    await other.getByRole('button', { name: 'Import 4 items' }).click()
    await other.waitForSelector('.alert-ok:has-text("Imported 4 items")')
    await other.getByRole('link', { name: 'Go to the vault' }).click()
    await side(other, 'Work').click()
    assert.deepEqual(await names(other), ['Deploy key', 'Web server'])
    await open(other, 'Web server')
    assert.deepEqual(await other.locator('.detail .related .tile-name').allTextContents(), ['Deploy key'], 'the link followed')
    await side(other, 'Personal').click()
    assert.deepEqual(await names(other), ['Alarm codes', 'Alarm codes'])

    // A third account puts them all in Personal, and can edit one from Work.
    const third = await s.person()
    await s.register(third, 'omar@example.test')
    await s.menu(third, 'Import & export')
    await pick(third, file)
    await third.fill('#imp-pw', EXPORT_PASSWORD)
    await third.getByRole('button', { name: 'Open export' }).click()
    await third.selectOption('#tr-vault', '')
    await third.waitForSelector('text=They were in Personal, Work; all of them go into this one.')
    await third.getByRole('button', { name: 'Import 4 items' }).click()
    await third.getByRole('link', { name: 'Go to the vault' }).click()
    await open(third, 'Web server')
    await third.getByRole('button', { name: 'Edit', exact: true }).click()
    await third.fill('#f-password', 'changed-After-Import-52')
    await third.click('.editor-foot .btn-primary')
    await third.waitForSelector('.detail h2:has-text("Web server")')
    await third.reload(); await s.unlock(third, 'omar@example.test')
    await open(third, 'Web server')
    await third.getByRole('button', { name: 'Reveal Password' }).click()
    await third.waitForSelector('.detail >> text=changed-After-Import-52')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('an item restored beside its original has a file of its own; exports and links say what they leave out', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'lena@example.test')
    await add(page, 'Insurance', async () => {
      await page.setInputFiles('input[aria-label="Attach a file"]', { name: 'policy.txt', mimeType: 'text/plain', buffer: Buffer.from('Policy number 12345') })
      await page.waitForSelector('.attachment-list li:has-text("policy.txt")')
    })
    await page.locator('.detail-actions').getByRole('button', { name: 'Share by link' }).click()
    await page.waitForSelector('.share-step >> text=1 attached file will not be in the copy')
    await page.getByRole('button', { name: 'Create link' }).click()
    const url = await page.getByLabel('Share link').inputValue()
    // Escape does not throw away a link that is shown only once.
    await page.getByLabel('Share link').press('Escape')
    assert.equal(await page.getByLabel('Share link').inputValue(), url)
    await page.getByRole('button', { name: 'Done' }).click()

    await s.settings(page, 'Backups')
    await page.getByRole('button', { name: 'Back up now' }).click()
    await page.waitForSelector('.backup-runs li:has-text("1 item,")')
    const file = await saved(page, () => page.locator('section[aria-labelledby="b-copies"]').getByRole('button', { name: 'Download' }).first().click())

    await s.menu(page, 'Import & export')
    await page.locator('form[aria-labelledby="s-export"] >> text=Not in this file: 1 attached file').waitFor()
    await pick(page, file)
    await page.fill('#imp-pw', PASSWORD)
    await page.getByRole('button', { name: 'Open backup' }).click()
    await page.waitForSelector('text=— 1 found', { timeout: 60_000 })
    await page.getByText('Skip items already in the vault').click()
    await page.getByRole('button', { name: 'Import 1 item' }).click()
    await page.waitForSelector('.alert-ok:has-text("Imported 1 item")')
    assert.equal(await page.locator('text=could not be stored').count(), 0)

    // Delete one of the two: the other still opens its file.
    await page.getByRole('link', { name: 'Go to the vault' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.row-item').length === 2)
    await open(page, 'Insurance')
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const gone = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/attachments/'))
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await gone
    await page.waitForFunction(() => document.querySelectorAll('.row-item').length === 1)
    await open(page, 'Insurance')
    const kept = await saved(page, () => page.getByRole('button', { name: 'Download policy.txt' }).click())
    assert.equal(kept.buffer.toString(), 'Policy number 12345')

    // The link, opened and then reloaded: told what happened, not "incomplete".
    const guest = await s.person()
    await guest.goto(url)
    await guest.getByRole('button', { name: 'Open it' }).click()
    await guest.waitForSelector('h1:has-text("Insurance")')
    await guest.reload()
    await guest.waitForSelector('text=You have opened this link here already')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('the backups page keeps unsaved settings, and gives out no copy while a vault is away', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'timo@example.test')
    await add(page, 'Bank', login(page, 'violet-Tractor-Mango-41'))
    await newVault(page, 'Holiday')
    await s.settings(page, 'Backups')
    await page.selectOption('#b-freq', 'weekly')
    await page.selectOption('#b-keep', '3')
    await page.waitForSelector('text=You have changed the settings below and not saved them.')
    await page.getByRole('button', { name: 'Back up now' }).click()
    await page.waitForSelector('.backup-runs li')
    assert.deepEqual([await page.inputValue('#b-freq'), await page.inputValue('#b-keep')], ['weekly', '3'], 'still as typed')

    // Back from a drive that said no: the reason stays on the page.
    await page.goto(`${s.base}/app/settings/backups#cloud-error=You%20did%20not%20allow%20Vault%20access.`)
    await page.reload()
    await s.unlock(page, 'timo@example.test')
    await page.waitForSelector('text=Last backup')
    await page.waitForSelector('.alert-error:has-text("You did not allow Vault access.")')

    await s.settings(page, 'Security')
    const card = page.locator('section[aria-labelledby="s-travel"]')
    await card.locator('.travel-vaults li', { hasText: 'Holiday' }).getByText('Safe for travel').click()
    await page.waitForSelector('text=Marked safe for travel')
    await card.getByRole('button', { name: 'Turn on travel mode' }).click()
    await page.waitForSelector('text=Travel mode is on.')
    await s.settings(page, 'Backups')
    await page.waitForSelector('text=Backups are still made and still hold every vault')
    assert.equal(await page.locator('section[aria-labelledby="b-copies"]').getByRole('button', { name: 'Download' }).first().isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: 'Test restore…' }).count(), 0)
    await s.menu(page, 'Import & export')
    await page.locator('form[aria-labelledby="s-export"] >> text=vaults that are away while travel mode is on').waitFor()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('an organization backup leaves out a collection whose permission set does not allow backups', async () => {
  const s = await start({ owner: 'alice@example.test' })
  try {
    const alice = await s.person()
    await s.register(alice, 'alice@example.test')
    await s.menu(alice, 'Organizations')
    await alice.getByRole('button', { name: /^(New organization|Create your company)$/ }).click()
    await alice.fill('#o-name', 'Acme')
    await alice.getByRole('button', { name: 'Create', exact: true }).click()
    await alice.waitForSelector('#ork-title')
    await alice.getByLabel('I have stored it somewhere safe').check()
    await alice.getByRole('button', { name: 'Done' }).click()
    await s.manage(alice, 'Acme', 'Collections')
    await s.newCollection(alice, 'Finance')
    await s.menu(alice, 'Vault')
    await add(alice, 'Payroll', login(alice, 'ledger-Quartz-Harbor-8'))
    await alice.locator('.detail-actions').getByRole('button', { name: 'Share', exact: true }).click()
    await alice.selectOption('select[aria-label="Collection"]', { label: 'Acme / Finance' })
    await alice.getByRole('button', { name: 'Move to collection' }).click()
    await alice.waitForSelector('.badge-shared:has-text("Acme / Finance")')

    // The same collection, as someone given a set without backups sees it.
    let changed = 0
    await alice.route((u) => u.pathname.startsWith('/api/orgs'), async (route) => {
      const res = await route.fetch()
      if (!/json/.test(res.headers()['content-type'] ?? '')) return route.fulfill({ response: res })
      const body = JSON.parse(await res.text(), (k, v) => (k === 'rights' && v && typeof v === 'object' && 'export' in v ? (changed++, { ...v, export: false }) : v))
      return route.fulfill({ response: res, json: body })
    })
    await alice.reload(); await s.unlock(alice, 'alice@example.test')
    await s.manage(alice, 'Acme', 'Recovery & backup')
    await alice.getByRole('button', { name: 'Back up this organization…' }).click()
    await alice.locator('.org-backup').waitFor()
    assert.ok(changed > 0, 'the answer was changed')
    assert.match(await alice.textContent('.org-backup'), /1 collection you cannot open or may not back up is left out/)
    assert.match(await alice.textContent('.org-backup'), /0 items in 0 collections/)
  } finally {
    await s.stop()
  }
})
