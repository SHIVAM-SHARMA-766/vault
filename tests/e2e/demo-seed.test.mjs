// scripts/demo-seed.mjs drives the real app, so a page that changes breaks it
// without any other test noticing. This runs it small, twice: the second run
// finds everything done and changes nothing.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ACCOUNT_PASSWORD, PASSWORD, start } from './helpers.mjs'

const SCRIPT = new URL('../../scripts/demo-seed.mjs', import.meta.url).pathname

test('the demo script fills a hosted server, and a second run changes nothing', async () => {
  const s = await start({ owner: 'op@example.test', edition: 'hosted' })
  const dir = mkdtempSync(join(tmpdir(), 'vault-demo-'))
  const out = join(dir, 'demo.json')
  const seed = () => new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: {
        ...process.env, BASE: s.base, DEMO_SMALL: '1', DEMO_LOCAL: '1', DEMO_OUT: out,
        OWNER_EMAIL: 'op@example.test', OWNER_PASSWORD: PASSWORD, OWNER_ACCOUNT_PASSWORD: ACCOUNT_PASSWORD,
        DEMO_PASSWORD: 'a demo passphrase for everyone', DEMO_ACCOUNT_PASSWORD: 'a demo account passphrase',
      },
    })
    let log = ''
    child.stdout.on('data', (d) => { log += d }); child.stderr.on('data', (d) => { log += d })
    // A step that never comes fails with the log, not by hanging the suite.
    const timer = setTimeout(() => { log += '\nstopped after 4 minutes'; child.kill() }, 240_000)
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, log }) })
  })
  try {
    const op = await s.person()
    await s.register(op, 'op@example.test')

    const first = await seed()
    assert.equal(first.code, 0, first.log)
    assert.match(first.log, /Acme Corp: complete/)
    const made = readFileSync(out, 'utf8')
    assert.equal(Object.keys(JSON.parse(made).accounts).length, 4)

    const again = await seed()
    assert.equal(again.code, 0, again.log)
    assert.match(again.log, /Acme Corp: already set up/)
    assert.equal(readFileSync(out, 'utf8'), made)
  } finally {
    await s.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
