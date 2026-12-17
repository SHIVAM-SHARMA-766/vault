// Sixteenth pass of the hosted-server review (Q1–Q2): the item editor.
// Switching an item to another type says which filled-in fields the new type
// has none for, and does not save them out of sight; the file picker is a
// button, not a full-width box.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

test('Q1 a type change names what it leaves out, and does not keep it hidden; Q2 the file picker is a button', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'dev@example.test')
    await page.click('.topbar .btn-primary')

    // Q2: the file picker sits as a button, not stretched across the form.
    const picker = await page.locator('.attach-btn').boundingBox()
    const form = await page.locator('.editor-body').boundingBox()
    assert.ok(picker.width < form.width / 2, `picker ${picker.width}px in a ${form.width}px form`)
    assert.ok(picker.height <= 40)

    await page.fill('#f-name', 'Old forum')
    await page.fill('#f-username', 'me@example.com')
    await page.fill('#f-password', 'password1')
    await page.selectOption('#f-type', 'note')
    await page.waitForSelector('text=A secure note has no username or email, password: they are not saved. Switch back to keep them.')
    // Back again: nothing lost while editing, and nothing to warn about.
    await page.selectOption('#f-type', 'login')
    assert.equal(await page.inputValue('#f-password'), 'password1')
    assert.equal(await page.locator('text=not saved. Switch back').count(), 0)
    await page.selectOption('#f-type', 'note')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Old forum")')

    // Saved as a note, the password is gone, not hidden: a login again is empty.
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.selectOption('#f-type', 'login')
    assert.equal(await page.inputValue('#f-password'), '')
    assert.equal(await page.inputValue('#f-username'), '')
    await page.getByRole('button', { name: 'Cancel' }).click()
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
