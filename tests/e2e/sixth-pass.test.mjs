// Product review, sixth pass (G1–G8): nothing typed or saved is lost without
// saying so, and what someone may do in an organization is changed in place and
// reaches them.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null)
const addItem = async (page, name, password) => {
  await page.click('.topbar .btn-primary')
  await page.fill('#f-name', name)
  await page.fill('#f-password', password)
  await page.click('.editor-foot .btn-primary')
  await page.waitForSelector(`.detail h2:has-text("${name}")`)
}
const openItem = (page, name) => page.locator('.row-item', { hasText: name }).click()
const editItem = async (page, name) => { await openItem(page, name); await page.getByRole('button', { name: 'Edit', exact: true }).click(); await page.waitForSelector('#f-name') }

test('an item changed on another device is never silently overwritten', async () => {
  const s = await start()
  try {
    const computer = await s.person()
    await s.register(computer, 'owner@example.test')
    await addItem(computer, 'Bank', 'first-password-1')
    const phone = await s.person({ width: 390, height: 844 })
    await phone.goto(`${s.base}/app/`)
    await s.unlock(phone, 'owner@example.test')
    await phone.locator('.row-item', { hasText: 'Bank' }).waitFor()

    // Both have it open; the computer saves first.
    await editItem(phone, 'Bank')
    await phone.fill('#f-notes', 'from the phone')
    await editItem(computer, 'Bank')
    await computer.fill('#f-password', 'second-password-2')
    await computer.click('.editor-foot .btn-primary')
    await computer.waitForSelector('.detail h2:has-text("Bank")')

    await phone.click('.editor-foot .btn-primary')
    const notice = phone.locator('.editor-notice')
    await notice.getByText('changed on another device').waitFor()
    assert.match(await notice.innerText(), /Changed there: password/)
    assert.equal(await phone.inputValue('#f-notes'), 'from the phone', 'what was typed is still there')
    await shot(phone, 'conflict-phone')
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    await notice.getByRole('button', { name: 'Drop mine and show the new one' }).click()
    await phone.waitForSelector('.detail h1:has-text("Bank"), .detail h2:has-text("Bank")')

    // Again, choosing one's own this time: the other version goes to history.
    await phone.getByRole('button', { name: 'Edit', exact: true }).click()
    assert.equal(await phone.inputValue('#f-password'), 'second-password-2')
    await phone.fill('#f-notes', 'mine')
    await editItem(computer, 'Bank')
    await computer.fill('#f-password', 'third-password-3')
    await computer.click('.editor-foot .btn-primary')
    await computer.waitForSelector('.detail h2:has-text("Bank")')
    await phone.click('.editor-foot .btn-primary')
    await phone.getByRole('button', { name: 'Save mine instead' }).click()
    await phone.waitForSelector('.detail h1:has-text("Bank"), .detail h2:has-text("Bank")')

    // The computer still shows its old copy: a star from there is refused, not forced.
    await computer.locator('.detail').getByRole('button', { name: /favorite/i }).first().click()
    await computer.getByText('changed on another device, so nothing was changed here').waitFor()
    await computer.getByText('mine', { exact: true }).waitFor()

    // Deleted elsewhere while being edited: kept as a new item.
    await computer.getByRole('button', { name: 'Edit', exact: true }).click()
    await computer.fill('#f-notes', 'typed before it went')
    await phone.getByRole('button', { name: 'More actions' }).click()
    await phone.getByRole('button', { name: 'Delete', exact: true }).click()
    await phone.getByRole('button', { name: /^(Yes, delete|Delete permanently|Delete)/ }).last().click()
    await phone.getByText('Entry deleted').waitFor()
    await computer.click('.editor-foot .btn-primary')
    await computer.getByText('deleted while you were editing it').waitFor()
    await shot(computer, 'deleted-meanwhile')
    await computer.getByRole('button', { name: 'Save as a new item' }).click()
    await computer.waitForSelector('.detail h2:has-text("Bank")')
    await computer.getByText('typed before it went').waitFor()
    assert.deepEqual(s.errors, [])
  } finally { await s.stop() }
})

test('typed but not saved: leaving asks first, in the editor', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'owner@example.test')
    await addItem(page, 'One', 'first-password-1')
    await addItem(page, 'Two', 'first-password-2')
    // Nothing typed: nothing asked.
    await editItem(page, 'One')
    await openItem(page, 'Two')
    await page.waitForSelector('.detail h2:has-text("Two")')

    await editItem(page, 'One')
    await page.fill('#f-notes', 'half a thought')
    await openItem(page, 'Two')
    await page.getByText('You have changes that are not saved.').waitFor()
    await shot(page, 'unsaved')
    await page.getByRole('button', { name: 'Keep editing' }).click()
    assert.equal(await page.inputValue('#f-notes'), 'half a thought')

    // Another page, and the browser's Back, ask too.
    await s.menu(page, 'Account settings')
    await page.getByRole('button', { name: 'Keep editing' }).click()
    assert.equal(await page.inputValue('#f-notes'), 'half a thought')
    await s.menu(page, 'Account settings')
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await page.waitForSelector('.settings-head h1')
    await s.menu(page, 'Vault')
    await editItem(page, 'One')
    assert.equal(await page.inputValue('#f-notes'), '')
    await page.fill('#f-notes', 'again')
    await page.goBack()
    await page.getByRole('button', { name: 'Keep editing' }).click()
    assert.equal(await page.inputValue('#f-notes'), 'again')
    assert.equal(new URL(page.url()).pathname, '/app/')

    // A new item, abandoned for another new one, starts empty.
    await page.click('.topbar .btn-primary')
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await page.waitForSelector('.editor h2:has-text("New item")')
    await page.fill('#f-name', 'Draft')
    await page.click('.topbar .btn-primary')
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await page.waitForFunction(() => document.querySelector('#f-name')?.value === '')
    // Saving leaves nothing to ask about.
    await page.fill('#f-name', 'Three')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Three")')
    await openItem(page, 'Two')
    await page.waitForSelector('.detail h2:has-text("Two")')
    assert.deepEqual(s.errors, [])
  } finally { await s.stop() }
})

test('permissions and roles change in place and reach the person; a member can leave', async () => {
  const s = await start()
  try {
    const alice = await s.person()
    await s.register(alice, 'alice@example.test')
    const bob = await s.person()
    await s.register(bob, 'bob@example.test')
    await s.menu(alice, 'Organizations')
    await alice.getByRole('button', { name: 'New organization' }).click()
    await alice.fill('#o-name', 'Acme')
    await alice.getByRole('button', { name: 'Create', exact: true }).click()
    await alice.waitForSelector('#ork-title')
    await alice.getByLabel('I have stored it somewhere safe').check()
    await alice.getByRole('button', { name: 'Done' }).click()
    await s.manage(alice, 'Acme', 'Members')
    await alice.getByRole('button', { name: 'Invite someone' }).click()
    await alice.fill('input[aria-label="Email to invite"]', 'bob@example.test')
    await alice.fill('input[aria-label="Name for this member"]', 'Bob')
    await alice.getByRole('button', { name: 'Invite', exact: true }).click()
    await s.menu(bob, 'Organizations')
    await bob.getByRole('button', { name: 'Accept' }).click()
    await bob.waitForSelector('text=An admin must confirm you')
    await alice.reload(); await s.unlock(alice, 'alice@example.test'); await s.manage(alice, 'Acme', 'Members')
    await alice.locator('.device-row', { hasText: 'Bob' }).getByRole('button', { name: 'Confirm…' }).click()
    await alice.getByRole('button', { name: 'It matches — confirm' }).click()
    await alice.waitForSelector('.device-row:has-text("Bob") >> text=confirmed')

    // A group with a collection, as Editor; Bob in it.
    await s.manage(alice, 'Acme', 'Collections'); await s.newCollection(alice, 'Servers')
    await s.manage(alice, 'Acme', 'Groups'); await s.newGroup(alice, 'Engineering'); await s.addToGroup(alice, 'Engineering', 'Bob')
    await alice.selectOption('#g-coll', { label: 'Servers' })
    await alice.selectOption('#g-set', { label: 'Editor' })
    await alice.getByRole('button', { name: 'Give', exact: true }).click()
    await alice.locator('.entity-people li', { hasText: 'Servers' }).waitFor()
    const bobSees = async (words) => {
      await bob.reload(); await s.unlock(bob, 'bob@example.test'); await s.menu(bob, 'Organizations')
      await bob.locator('.collection-row', { hasText: 'Servers' }).getByText(words).waitFor()
    }
    await bobSees('Editor')
    await alice.getByLabel('What Engineering may do in Servers').selectOption({ label: 'Use only' })
    await alice.getByText('Engineering: Use only in Servers').waitFor()
    await shot(alice, 'group-page')
    await bobSees('Use only')

    // On the collection's own page, his access is shown as the group's.
    await s.manage(alice, 'Acme', 'Collections'); await s.openCollection(alice, 'Servers')
    await alice.locator('.entity-people li', { hasText: 'through Engineering' }).waitFor()
    await shot(alice, 'collection-page')
    // Directly given, it changes in place too.
    await alice.getByRole('button', { name: 'Take Servers away from Engineering' }).click()
    await alice.selectOption('select[aria-label="Member"]', { label: 'Bob' })
    await alice.getByRole('button', { name: 'Give access' }).click()
    await alice.getByLabel('What Bob may do in Servers').selectOption({ label: 'Manager' })
    await alice.getByText('Bob: Manager in Servers').waitFor()
    await bobSees('Manager')

    // The owner makes him an admin, and a member again.
    await s.manage(alice, 'Acme', 'Members')
    await alice.getByRole('button', { name: 'Make Bob an admin' }).click()
    await shot(alice, 'make-admin')
    await alice.getByRole('button', { name: 'Yes, make an admin' }).click()
    await alice.getByText('Bob is an admin now').waitFor()
    await bob.reload(); await s.unlock(bob, 'bob@example.test'); await s.manage(bob, 'Acme', 'Members')
    assert.equal(await bob.getByRole('button', { name: /^Make / }).count(), 0, 'an admin does not change roles')
    await alice.getByRole('button', { name: 'Make Bob a member' }).click()
    await alice.getByRole('button', { name: 'Yes, make a member' }).click()
    await alice.getByText('Bob is a member now').waitFor()
    await s.manage(alice, 'Acme', 'Activity')
    for (const t of ['Made someone an admin', 'Changed what a group may do', 'Took a collection from a group', 'Added someone to a group']) await alice.locator('.org-activity tr', { hasText: t }).first().waitFor()
    await alice.locator('.org-activity tr', { hasText: 'Added someone to a group' }).filter({ hasText: 'Bob · Engineering' }).waitFor()
    await shot(alice, 'activity')

    // Bob leaves by himself; an owner has no such button.
    await bob.reload(); await s.unlock(bob, 'bob@example.test'); await s.menu(bob, 'Organizations')
    await bob.getByRole('button', { name: 'Leave Acme' }).click()
    await shot(bob, 'leave')
    await bob.getByRole('button', { name: 'Yes, leave Acme' }).click()
    await bob.getByText('You left Acme').waitFor()
    await bob.getByText('No organizations yet').waitFor()
    await s.menu(alice, 'Organizations')
    assert.equal(await alice.getByRole('button', { name: 'Leave Acme' }).count(), 0)
    assert.deepEqual(s.errors, [])
  } finally { await s.stop() }
})
