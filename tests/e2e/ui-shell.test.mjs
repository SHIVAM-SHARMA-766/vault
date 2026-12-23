// UI/UX plan, section B (docs/UI-UX-PLAN.md): the app shell. B1 on a phone
// the console is reached from the account menu, not two unlabelled icons;
// B2 a strip of section chips fades where more are hidden; B3 no accent line
// over the console sidebar alone; B4 sidebar notes are one short line.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const OWNER = 'shell@example.test'

test('B1–B4: the switch, the chip strips, the console line and the sidebar notes', async () => {
  const s = await start({ owner: OWNER, edition: 'hosted' })
  try {
    const page = await s.person()
    await s.register(page, OWNER)

    // B4: each sidebar's note fits on two lines at most.
    await s.settings(page, 'Account')
    const tall = async () => page.locator('.sidebar-foot:visible').first().evaluate((el) => el.getBoundingClientRect().height)
    assert.ok(await tall() <= 14 + 2 * 18, `the settings note is ${await tall()}px tall`)

    // B3: on a wide screen the console's sidebar has no line of its own.
    await page.locator('.workspace-switch a', { hasText: 'Admin console' }).click()
    await page.waitForSelector('.console-layout .sidebar')
    assert.equal(await page.locator('.console-layout .sidebar').evaluate((el) => getComputedStyle(el).borderTopWidth), '0px')
    assert.ok(await tall() <= 14 + 2 * 18, `the console note is ${await tall()}px tall`)

    // B1: on a phone there is no icon-only switch; the account menu goes both ways.
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.locator('.workspace-switch').isVisible(), false)
    await s.menu(page, 'Vault')
    await page.waitForSelector('.topbar .search input')
    await s.menu(page, 'Admin console')
    await page.waitForSelector('.console-chips')

    // B2: the strip says there is more to the right, and once scrolled to its
    // end, that there is more to the left.
    const strip = page.locator('.console-chips')
    assert.match(await strip.getAttribute('data-more'), /r/)
    assert.notEqual(await strip.evaluate((el) => getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage), 'none')
    await strip.evaluate((el) => { el.scrollLeft = el.scrollWidth })
    await page.waitForFunction(() => document.querySelector('.console-chips')?.dataset.more === 'l')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
