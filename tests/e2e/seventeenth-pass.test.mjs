// Seventeenth pass of the hosted-server review (R1–R2): the public website, as
// a first-time visitor sees it. Every page fits a phone: the Security page's
// key diagram scrolls inside its box; it widened the whole page to 720px and
// shrank every line of text. The website names the key derivation the app
// uses, Argon2id, as the sign-in page does; it still said PBKDF2.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

const PAGES = ['/', '/features', '/how-it-works', '/security', '/faq', '/about', '/get']

test('R1 every public page fits a phone, without scrolling sideways', async () => {
  const s = await start({ edition: 'hosted' })
  try {
    for (const width of [320, 390]) {
      const page = await s.person({ width, height: 800 })
      for (const path of PAGES) {
        await page.goto(`${s.base}${path}`)
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        assert.equal(over, 0, `${path} at ${width}px is ${over}px too wide`)
      }
      // The diagram still shows all of itself: it scrolls within its box.
      await page.goto(`${s.base}/security`)
      const d = await page.locator('.diagram').first().evaluate((e) => ({ inner: e.scrollWidth, box: e.clientWidth, overflow: getComputedStyle(e).overflowX }))
      assert.ok(d.inner > d.box && d.overflow === 'auto', JSON.stringify(d))
      await page.context().close()
    }
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})

test('R2 the website names the key derivation the app uses, as the sign-in page does', async () => {
  const s = await start({ edition: 'hosted' })
  try {
    const page = await s.person()
    for (const path of ['/', '/how-it-works', '/security', '/faq']) {
      await page.goto(`${s.base}${path}`)
      const text = await page.locator('main').textContent()
      assert.ok(text.includes('Argon2id'), `${path} names Argon2id`)
      assert.ok(!/600,000 rounds of PBKDF2|PBKDF2 · 600,000|PBKDF2-SHA256, 600,000 rounds\s+←/.test(text), `${path} no longer says new keys come from PBKDF2`)
    }
    await page.goto(`${s.base}/app/`)
    await page.waitForSelector('text=keys derived by Argon2id in this browser')
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
