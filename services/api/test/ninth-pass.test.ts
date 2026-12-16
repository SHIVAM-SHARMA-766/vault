// The ninth review pass: the ways into an account.

import test from 'node:test'
import assert from 'node:assert/strict'

import { fixtureB64, harness, registration } from './harness.js'

const AUTH = fixtureB64('auth-key')
const PROOF = fixtureB64('account-proof')
const account = (proof = PROOF) => ({ salt: fixtureB64('account-salt', 16), m: 19_456, t: 2, p: 1, proof })
const EMAIL = 'ways@example.test'
let host = 1
const ip = () => `203.0.113.${host++ % 250}`
const settle = () => new Promise((r) => setTimeout(r, 30))
type H = ReturnType<typeof harness>

async function person(opts: Parameters<typeof harness>[0] = {}, extra: Record<string, unknown> = { account: account() }) {
  const h = harness({ allowRegistration: true, mail: true, ...opts })
  const reg = await h.request('POST', '/api/auth/register', { ip: ip(), body: registration({ email: EMAIL, ...extra }) })
  assert.equal(reg.status, 201)
  return { h, token: String(reg.body['accessToken']), reg: reg.body }
}
const resetCode = (h: H, n = -1) => decodeURIComponent(/account-reset=([^&\s]+)/.exec(h.outbox.filter((m) => /Reset your Vault/.test(m.subject)).at(n)!.text)![1]!)
const forgot = async (h: H) => { await h.request('POST', '/api/auth/account/forgot', { ip: ip(), body: { email: EMAIL } }); await settle() }
const reset = (h: H, code: string, proof: string, extra = {}) =>
  h.request('POST', '/api/auth/account/reset', { ip: ip(), body: { email: EMAIL, code, account: account(proof), ...extra } })

test('a stolen session cannot be used to guess the master password or the account password', async () => {
  const { h, token } = await person()
  const wrong = { currentAuthKey: fixtureB64('guess') }
  for (let i = 0; i < 20; i++) assert.equal((await h.request('POST', '/api/auth/2fa/setup', { token, body: wrong })).status, 401)
  assert.equal((await h.request('POST', '/api/auth/2fa/setup', { token, body: wrong })).status, 429)
  // One count for every door, and the right password does not get past it.
  assert.equal((await h.request('POST', '/api/auth/passkeys/options', { token, body: { currentAuthKey: AUTH } })).status, 429)
  assert.equal((await h.request('PUT', '/api/auth/account/password', { token, body: { account: account(), currentAccountProof: PROOF } })).status, 429)
  // Signing in again is counted apart, so the owner is not locked out.
  assert.equal((await h.request('POST', '/api/auth/account/login', { ip: ip(), body: { email: EMAIL, accountProof: PROOF } })).status, 200)
})

test('a reset link survives a refused password, and a new password ends every other link', async () => {
  const { h } = await person()
  await forgot(h); await forgot(h)
  const [first, second] = [resetCode(h, 0), resetCode(h, 1)]
  assert.notEqual(first, second)
  assert.equal((await reset(h, first, fixtureB64('new'), { masterCheck: AUTH })).status, 400, 'the master password is refused')
  assert.equal((await reset(h, first, fixtureB64('new'))).status, 200, 'the same link still works')
  assert.equal((await reset(h, second, fixtureB64('newer'))).status, 400, 'the other link has ended')
})

test('changing the account password in Settings ends reset links too', async () => {
  const { h, token } = await person()
  await forgot(h)
  assert.equal((await h.request('PUT', '/api/auth/account/password', { token, body: { account: account(fixtureB64('new')), currentAccountProof: PROOF } })).status, 200)
  assert.equal((await reset(h, resetCode(h), fixtureB64('stolen'))).status, 400)
})

test('an account from before account passwords is told by email how to get in', async () => {
  const { h } = await person({}, {})
  const known = await h.request('POST', '/api/auth/account/forgot', { ip: ip(), body: { email: EMAIL } })
  const unknown = await h.request('POST', '/api/auth/account/forgot', { ip: ip(), body: { email: 'nobody@example.test' } })
  assert.deepEqual(known.body, unknown.body)
  await settle()
  assert.deepEqual(h.outbox.map((m) => [m.to, m.subject]), [[EMAIL, 'Your Vault account has no account password yet']])
})

test('changes to who can get in are emailed to the owner', async () => {
  const { h, token } = await person()
  assert.equal((await h.request('POST', '/api/auth/recovery/rotate', { token, body: { currentAuthKey: AUTH, recoveryAuthKey: fixtureB64('rk2'), wrappedVaultKeyForRecovery: registration({})['wrappedVaultKeyForRecovery'] } })).status, 200)
  const r = registration({})
  assert.equal((await h.request('POST', '/api/auth/change-password', { token, body: { currentAuthKey: AUTH, newAuthKey: fixtureB64('next'), kdf: r['kdf'], wrappedVaultKey: r['wrappedVaultKey'] } })).status, 200)
  await settle()
  assert.deepEqual(h.outbox.map((m) => m.subject).sort(), [
    'Vault security: a new recovery key was issued, and the old one stopped working',
    'Vault security: your master password was changed',
  ])
  for (const m of h.outbox) { assert.equal(m.to, EMAIL); assert.match(m.text, /If it was not/) }
})

test('signing in with the recovery key says which key settings the account had', async () => {
  const { h } = await person()
  const r = await h.request('POST', '/api/auth/recovery-login', { ip: ip(), body: { email: EMAIL, recoveryAuthKey: registration({})['recoveryAuthKey'] } })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body['kdf'], registration({})['kdf'])
})

/** An account with no vault, signed up by code. */
async function signedUp(h: H) {
  await h.request('POST', '/api/auth/account/signup', { ip: ip(), body: { email: EMAIL } })
  await settle()
  const code = /\b(\d{6})\b/.exec(h.outbox.at(-1)!.text)![1]!
  const v = await h.request('POST', '/api/auth/account/signup/verify', { ip: ip(), body: { email: EMAIL, code, account: account() } })
  assert.equal(v.status, 201)
  return String(v.body['accountToken'])
}
const status = async (h: H, accountToken: string) => (await h.request('POST', '/api/auth/vault/status', { ip: ip(), body: { accountToken } })).body

test('a request turned down says so, and can be made again', async () => {
  const h = harness({ adminEmails: ['owner@example.com'], allowRegistration: false, mail: true })
  const accountToken = await signedUp(h)
  assert.equal((await h.request('POST', '/api/auth/vault/request', { ip: ip(), body: { accountToken, note: 'me' } })).status, 200)
  const userId = String((await h.store.query('SYSTEM', 'VREQ#'))[0]!['userId'])
  const { decide } = await import('../src/routes/signup.js')
  await decide(h.app, 'admin', userId, false)
  await settle()
  assert.equal(h.outbox.at(-1)!.subject, 'Your request for a vault was turned down')
  assert.equal((await status(h, accountToken))['declined'], true)
  assert.equal((await h.request('POST', '/api/auth/vault/request', { ip: ip(), body: { accountToken, note: 'again' } })).status, 200)
  const again = await status(h, accountToken)
  assert.deepEqual([again['requested'], again['declined']], [true, false])
  await decide(h.app, 'admin', userId, true)
  await assert.rejects(decide(h.app, 'admin', userId, false), /already approved/)
  assert.equal((await status(h, accountToken))['approved'], true)
})

test('an address with an account but no vault cannot be taken by someone else registering it', async () => {
  const h = harness({ allowRegistration: true, mail: true })
  const accountToken = await signedUp(h)
  const stranger = await h.request('POST', '/api/auth/register', { ip: ip(), body: registration({ email: EMAIL, account: account(fixtureB64('stranger')) }) })
  assert.equal(stranger.status, 403)
  assert.equal((await h.request('POST', '/api/auth/register', { ip: ip(), body: registration({ email: EMAIL, accountToken }) })).status, 201, 'its owner goes on from it')
})

test('sign-up codes: tries sent together are counted one by one', async () => {
  const h = harness({ allowRegistration: true, mail: true })
  await h.request('POST', '/api/auth/account/signup', { ip: ip(), body: { email: EMAIL } })
  await settle()
  const code = /\b(\d{6})\b/.exec(h.outbox.at(-1)!.text)![1]!
  const wrong = code === '000000' ? '111111' : '000000'
  const tries = await Promise.all(Array.from({ length: 12 }, () => h.request('POST', '/api/auth/account/signup/verify', { ip: ip(), body: { email: EMAIL, code: wrong, account: account() } })))
  assert.ok(tries.filter((r) => r.status === 429).length >= 6, 'most were not even compared')
})
