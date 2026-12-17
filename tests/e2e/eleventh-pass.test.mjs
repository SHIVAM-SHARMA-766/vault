// Eleventh pass of the hosted-server review (L1–L5): the vault used every
// day. No window over the page for search or shortcuts; a star on a shared
// item is the person's own; one-time codes from a whole otpauth:// link; an
// older version restored onto today's files; files deleted with their items.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

async function add(page, name, password) {
  await page.click('.topbar .btn-primary')
  await page.fill('#f-name', name)
  if (password) await page.fill('#f-password', password)
  await page.click('.editor-foot .btn-primary')
  await page.waitForSelector(`.detail h2:has-text("${name}")`)
}

/** The latest sign-in the page sent, to ask the server what it holds. */
function watchAuth(page) {
  const seen = { auth: '' }
  // The app's own header (decisions/0004), not Authorization.
  page.on('request', (r) => { const a = r.headers()['x-vault-auth']; if (a && r.url().includes('/api/')) seen.auth = a })
  return seen
}
async function fileCount(s, seen) {
  const res = await fetch(`${s.base}/api/attachments`, { headers: { 'x-vault-auth': seen.auth } })
  assert.equal(res.status, 200)
  return (await res.json()).count
}

test('L1 search and shortcuts open in the page, never in a window over it', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await s.register(page, 'dev@example.test')
    await add(page, 'GitHub', 'octo-Cat-Rocket-Lime-9')
    await add(page, 'Gmail', 'blue-Whale-Paper-Moon-4')
    await page.keyboard.press('Escape')

    // Ctrl+K goes to the vault's own search; Enter opens the first item found.
    await page.keyboard.press('Control+k')
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Search vault')
    await page.keyboard.type('git')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.detail h2:has-text("GitHub")')
    assert.equal(await page.locator('[role="dialog"], .modal-backdrop').count(), 0)

    // Shift+Enter copies its password; Ctrl+K again selects what was typed.
    await page.keyboard.press('Control+k')
    await page.keyboard.type('gmail')
    assert.equal(await page.inputValue('input[aria-label="Search vault"]'), 'gmail')
    await page.keyboard.press('Shift+Enter')
    await page.waitForSelector('text=Password for Gmail copied', { state: 'attached' })
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'blue-Whale-Paper-Moon-4')

    // ↓ moves into the list; Escape empties the search, then leaves it.
    await page.keyboard.press('ArrowDown')
    assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /Gmail/)
    await page.focus('input[aria-label="Search vault"]')
    await page.keyboard.press('Escape')
    assert.equal(await page.inputValue('input[aria-label="Search vault"]'), '')
    await page.keyboard.press('Escape')

    // ? lists the shortcuts in the detail pane; Escape or ? closes them.
    await page.keyboard.press('?')
    await page.waitForSelector('.pane #ks-title')
    assert.equal(await page.locator('[role="dialog"], .modal-backdrop').count(), 0)
    await page.keyboard.press('Escape')
    await page.waitForSelector('#ks-title', { state: 'detached' })
    // The vault's home pane, once no item is open, says where they are.
    await page.keyboard.press('Escape')
    await page.waitForSelector('.home')
    await page.locator('.home-foot').getByRole('button', { name: 'Keyboard shortcuts' }).click()
    await page.waitForSelector('.pane #ks-title')
    await page.getByRole('button', { name: 'Close the shortcuts' }).click()
    await page.waitForSelector('#ks-title', { state: 'detached' })
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('L2 a star on a shared item is the person’s own, also for someone who may only view it', async () => {
  const s = await start({ owner: 'alice@example.test' })
  try {
    const alice = await s.person()
    await s.register(alice, 'alice@example.test')
    await s.setRegistration(true)
    const bob = await s.person()
    await s.register(bob, 'bob@example.test')

    await s.menu(alice, 'Organizations')
    await alice.getByRole('button', { name: /^(New organization|Create your company)$/ }).click()
    await alice.fill('#o-name', 'Acme')
    await alice.getByRole('button', { name: 'Create', exact: true }).click()
    await alice.waitForSelector('#ork-title')
    await alice.getByLabel('I have stored it somewhere safe').check()
    await alice.getByRole('button', { name: 'Done' }).click()
    await s.manage(alice, 'Acme', 'Collections')
    await s.newCollection(alice, 'Finance')
    await s.manage(alice, 'Acme', 'Members')
    await alice.getByRole('button', { name: 'Invite someone' }).click()
    await alice.fill('input[aria-label="Email to invite"]', 'bob@example.test')
    await alice.fill('input[aria-label="Name for this member"]', 'Bob')
    await alice.getByRole('button', { name: 'Invite', exact: true }).click()
    await s.menu(bob, 'Organizations')
    await bob.getByRole('button', { name: 'Accept' }).click()
    await bob.waitForSelector('text=An admin must confirm you')
    await alice.reload(); await s.unlock(alice, 'alice@example.test')
    await s.manage(alice, 'Acme', 'Members')
    await alice.locator('.device-row', { hasText: 'Bob' }).getByRole('button', { name: 'Confirm…' }).click()
    await alice.getByRole('button', { name: 'It matches — confirm' }).click()
    await alice.waitForSelector('.device-row:has-text("Bob") >> text=confirmed')
    await s.manage(alice, 'Acme', 'Collections')
    await s.openCollection(alice, 'Finance')
    await alice.selectOption('select[aria-label="Member"]', { label: 'Bob' })
    await alice.selectOption('select[aria-label="Permission set"]', { label: 'Viewer' })
    await alice.getByRole('button', { name: 'Give access' }).click()
    await alice.waitForSelector('.entity-people li:has-text("Bob")')

    // Alice stars her item, then shares it: her star goes with it.
    await s.menu(alice, 'Vault')
    await add(alice, 'Bank portal', 'Zq8!vN3#pL6@wR1x-long-enough')
    await alice.getByRole('button', { name: 'Toggle favorite' }).click()
    await alice.waitForSelector('.detail-actions .is-fav')
    await alice.getByRole('button', { name: 'Share', exact: true }).click()
    await alice.selectOption('select[aria-label="Collection"]', { label: 'Acme / Finance' })
    await alice.getByRole('button', { name: 'Move to collection' }).click()
    await alice.waitForSelector('.badge-shared:has-text("Acme / Finance")')
    await alice.waitForSelector('.detail-actions .is-fav')

    // Bob, who may only view it, does not get her star, and may give his own.
    await bob.reload(); await s.unlock(bob, 'bob@example.test')
    await s.menu(bob, 'Vault')
    await bob.locator('.row-item', { hasText: 'Bank portal' }).click()
    await bob.waitForSelector('.detail h2:has-text("Bank portal")')
    assert.equal(await bob.locator('.detail-actions .is-fav').count(), 0)
    const starred = bob.waitForResponse((r) => r.url().endsWith('/api/prefs') && r.request().method() === 'PUT' && r.ok())
    await bob.getByRole('button', { name: 'Toggle favorite' }).click()
    await bob.waitForSelector('.detail-actions .is-fav')
    await starred
    await bob.locator('.sidebar').getByRole('button', { name: /^Favorites/ }).click()
    await bob.waitForSelector('.row-item:has-text("Bank portal")')

    // Alice takes hers away: Bob keeps his, after a fresh unlock on both sides.
    const unstarred = alice.waitForResponse((r) => r.url().endsWith('/api/prefs') && r.request().method() === 'PUT' && r.ok())
    await alice.getByRole('button', { name: 'Toggle favorite' }).click()
    await alice.waitForFunction(() => !document.querySelector('.detail-actions .is-fav'))
    await unstarred
    await alice.reload(); await s.unlock(alice, 'alice@example.test')
    await s.menu(alice, 'Vault')
    await alice.locator('.row-item', { hasText: 'Bank portal' }).click()
    await alice.waitForSelector('.detail h2:has-text("Bank portal")')
    assert.equal(await alice.locator('.detail-actions .is-fav').count(), 0)
    await bob.reload(); await s.unlock(bob, 'bob@example.test')
    await s.menu(bob, 'Vault')
    await bob.locator('.row-item', { hasText: 'Bank portal' }).click()
    await bob.waitForSelector('.detail-actions .is-fav')
    assert.equal(await bob.locator('.toast-error, .toast.is-error').count(), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('L3 a one-time code from a whole otpauth link keeps its digits and period; a bad key is named', async () => {
  const s = await start()
  try {
    const page = await s.person()
    await s.register(page, 'dev@example.test')
    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'Bank')
    await page.fill('#f-totpSecret', 'not a key!')
    await page.waitForSelector('#f-totpSecret[aria-invalid="true"]')
    await page.waitForSelector('#f-totpSecret-hint:has-text("This cannot make a code")')
    await page.fill('#f-totpSecret', 'otpauth://totp/Bank:me?secret=JBSWY3DPEHPK3PXP&digits=8&period=60&algorithm=SHA256')
    await page.waitForSelector('#f-totpSecret-hint:has-text("Works: the code now is")')
    assert.match(await page.locator('#f-totpSecret-hint .mono').textContent(), /^\d{8}$/)
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Bank")')
    const code = (await page.locator('.totp').textContent()).replace(/\s/g, '')
    assert.match(code, /^\d{8}$/)
    assert.ok(Number((await page.locator('.totp-timer').textContent()).replace('s', '')) > 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('L4 L5 an older version comes back with today’s files; deleting several items deletes their files', async () => {
  const s = await start()
  try {
    const page = await s.person()
    const seen = watchAuth(page)
    await s.register(page, 'dev@example.test')
    const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`contents of ${name}`) })

    await page.click('.topbar .btn-primary')
    await page.fill('#f-name', 'Insurance')
    await page.setInputFiles('input[aria-label="Attach a file"]', file('old.txt'))
    await page.waitForSelector('.attachments li:has-text("old.txt")')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Insurance")')

    // A new name and a new file in place of the old one: the old file is deleted.
    await page.locator('.detail-actions').getByRole('button', { name: 'Edit' }).click()
    await page.fill('#f-name', 'Insurance 2027')
    await page.getByRole('button', { name: 'Remove old.txt' }).click()
    await page.setInputFiles('input[aria-label="Attach a file"]', file('new.txt'))
    await page.waitForSelector('.attachments li:has-text("new.txt")')
    await page.click('.editor-foot .btn-primary')
    await page.waitForSelector('.detail h2:has-text("Insurance 2027")')
    for (let i = 0; i < 50 && (await fileCount(s, seen)) !== 1; i++) await page.waitForTimeout(100)
    assert.equal(await fileCount(s, seen), 1)

    // The first version comes back with its name, and with today's file.
    await page.getByRole('button', { name: 'History' }).click()
    await page.locator('.history-row').first().click()
    await page.getByRole('button', { name: 'Restore this version' }).click()
    await page.waitForSelector('.detail h2:text-is("Insurance")')
    await page.waitForSelector('.detail .attachment-list li:has-text("new.txt")')
    assert.equal(await page.locator('.detail .attachment-list li:has-text("old.txt")').count(), 0)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download new.txt' }).click()
    assert.equal((await download).suggestedFilename(), 'new.txt')

    // Deleting it with others removes its file from the server too.
    await add(page, 'Spare')
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByLabel('Select all shown').check()
    await page.locator('.bulk-actions').getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await page.waitForSelector('text=2 items deleted', { state: 'attached' })
    for (let i = 0; i < 50 && (await fileCount(s, seen)) !== 0; i++) await page.waitForTimeout(100)
    assert.equal(await fileCount(s, seen), 0)
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
