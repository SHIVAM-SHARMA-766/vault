// Product review R1: every text can be read, in light and in dark. Each visible
// text is measured against what is painted behind it, to WCAG AA: 4.5 to 1,
// or 3 to 1 for large text. Controls that are off are exempt, as in WCAG.

import test from 'node:test'
import assert from 'node:assert/strict'

import { start } from './helpers.mjs'

/** The visible texts that are too faint, as "text ratio". Runs in the page. */
function faint() {
  const parse = (c) => {
    const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(c)
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]]
    // color-mix() computes to color(srgb r g b / a), each from 0 to 1.
    const n = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)/.exec(c)
    return n ? [n[1] * 255, n[2] * 255, n[3] * 255, n[4] === undefined ? 1 : +n[4]] : null
  }
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
  const light = (c) => {
    const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
  // What is behind an element: one color, or each stop of a gradient.
  const behind = (el) => {
    const layers = []
    let stops = null
    for (let e = el; e; e = e.parentElement) {
      const st = getComputedStyle(e)
      if (st.backgroundImage.includes('url(')) return null
      const found = st.backgroundImage.match(/(?:rgba?|color)\([^()]*\)/g)?.map(parse).filter(Boolean)
      if (found?.length && found.every((c) => c[3] === 1)) { stops = found; break }
      const c = parse(st.backgroundColor)
      if (c?.[3] === 1) { stops = [c]; break }
      if (c?.[3] > 0) layers.push(c)
    }
    return (stops ?? [[255, 255, 255, 1]]).map((s) => layers.reduceRight((under, top) => over(top, under), s))
  }
  const out = new Set()
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect()
    const st = getComputedStyle(e)
    if (!r.width || !r.height || st.visibility === 'hidden' || e.closest('[disabled], option, [aria-disabled=true]')) continue
    const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim()
    const back = text && behind(e)
    const color = parse(st.color)
    if (!back || !color) continue
    const size = parseFloat(st.fontSize)
    const large = size >= 24 || (size >= 18.66 && +st.fontWeight >= 700)
    const worst = Math.min(...back.map((b) => ratio(over(color, b), b)))
    if (worst < (large ? 3 : 4.5)) out.add(`${text.slice(0, 40)} ${worst.toFixed(2)}`)
  }
  return [...out]
}

test('every text can be read, in light and in dark', async () => {
  const s = await start()
  try {
    const page = await s.person()
    const bad = []
    const look = async (name) => {
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme })
        await page.waitForTimeout(250)
        for (const x of await page.evaluate(faint)) bad.push(`${name}, ${colorScheme}: ${x}`)
      }
    }
    const go = async (to) => {
      await page.evaluate((x) => { history.pushState(null, '', x); window.dispatchEvent(new Event('vault:navigate')) }, to)
      await page.waitForTimeout(500)
    }
    await page.goto(`${s.base}/app/`)
    await page.getByRole('button', { name: 'Create an account' }).waitFor()
    await look('sign-in')
    await s.register(page, 'owner@example.test')
    for (const n of [1, 2, 3]) await s.register(await s.person(), `person${n}@example.test`)
    await look('vault')

    // Every color an initial can have, whoever the people here happen to be.
    await page.evaluate(() => {
      const row = document.createElement('div')
      row.id = 'all-initials'
      for (let i = 0; i < 8; i++) row.insertAdjacentHTML('beforeend', `<span class="monogram av-${i}">${i}</span>`)
      document.querySelector('main, .vault, #root').append(row)
    })
    await look('initials')
    await page.evaluate(() => document.getElementById('all-initials').remove())

    await s.menu(page, 'Organizations')
    await page.getByRole('button', { name: 'New organization' }).click()
    await look('new organization')
    await page.fill('#o-name', 'Acme')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForSelector('#ork-title')
    await page.getByLabel('I have stored it somewhere safe').check()
    await page.getByRole('button', { name: 'Done' }).click()
    await s.manage(page, 'Acme', 'Collections')
    await s.newCollection(page, 'Finance')
    const org = new URL(page.url()).pathname.match(/^\/app\/console\/org\/[^/]+/)[0]
    for (const x of ['members', 'groups', 'collections', 'health', 'sets', 'policies', 'activity', 'recovery']) { await go(`${org}/${x}`); await look(x) }
    for (const x of ['overview', 'users', 'roles', 'orgs', 'invites', 'desk', 'audit', 'reports', 'website', 'system']) { await go(`/app/console/server/${x}`); await look(x) }
    await go('/app/console/server/users')
    await page.getByRole('button', { name: 'Open person1@example.test' }).click()
    await page.getByRole('button', { name: 'Delete account' }).waitFor()
    await look('an account')
    await page.getByRole('button', { name: 'Disable', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, disable' }).click()
    await page.getByRole('button', { name: 'Enable', exact: true }).waitFor()
    await look('a disabled account')
    for (const x of ['account', 'security', 'preferences', 'backups', 'emergency']) { await go(`/app/settings/${x}`); await look(`settings ${x}`) }

    // A server's own accent: its main buttons wear it, and can be read in it.
    const button = () => page.locator('.btn-primary:not([disabled])').first().evaluate((e) => getComputedStyle(e).backgroundImage)
    await go('/app/settings/backups')
    const violet = await button()
    for (const accent of ['blue', 'teal', 'green', 'orange', 'rose', 'slate']) {
      await page.evaluate((x) => { document.documentElement.dataset.accent = x }, accent)
      assert.notEqual(await button(), violet, `the main button in ${accent}`)
      for (const to of ['/app/settings/account', '/app/settings/backups', '/app/console/server/invites']) { await go(to); await look(`${to} in ${accent}`) }
      await go('/app/settings/backups')
    }
    assert.deepEqual(bad, [])
    assert.deepEqual(s.errors, [])
  } finally {
    await s.stop()
  }
})
