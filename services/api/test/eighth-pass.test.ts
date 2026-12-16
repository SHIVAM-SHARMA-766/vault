// The eighth review pass: what a deleted or suspended company still held, what
// counts as a live share link, and what travel mode keeps off a device.

import test from 'node:test'
import assert from 'node:assert/strict'

import { generateIdentityKeyPair, generateOrgKey, sealOrgKey, sealOrgMeta, toBase64Url } from '@vault/crypto'

import { companyForEmail, setTxtResolver } from '../src/routes/tenants.js'
import { SHARE_MAX_ACTIVE } from '../src/routes/shares.js'
import { fixtureB64, harness, registration, sealedBlob } from './harness.js'

type H = ReturnType<typeof harness>

async function operator() {
  const h = harness({ edition: 'hosted', adminEmails: ['owner@example.com'], allowRegistration: true, mail: true })
  const keys = await generateIdentityKeyPair()
  const token = String((await h.request('POST', '/api/auth/register', {
    body: registration({ email: 'owner@example.com', authKey: fixtureB64('owner'), identity: { publicKey: toBase64Url(keys.publicKey), wrappedPrivateKey: sealedBlob('owner-pk', 160) } }),
  })).body['accessToken'])
  const company = async (name: string) => {
    const orgKey = generateOrgKey()
    const id = crypto.randomUUID()
    assert.equal((await h.request('POST', '/api/orgs', { token, body: { id, hint: name, label: 'owner', nameBlob: await sealOrgMeta(id, { name }, orgKey), orgKeyBlob: await sealOrgKey(keys.publicKey, orgKey, id) } })).status, 201)
    return id
  }
  return { h, token, company }
}

/** Claims a domain for a company and answers its DNS check. */
async function verify(h: H, token: string, org: string, domain: string, during: () => Promise<unknown> = async () => {}) {
  const claim = await h.request('POST', `/api/admin/orgs/${org}/domains`, { token, body: { domain } })
  if (claim.status >= 400) return claim
  const record = claim.body['record'] as { value: string }
  setTxtResolver(async () => { await during(); return [[record.value]] })
  try { return await h.request('POST', `/api/admin/orgs/${org}/domains/${domain}/verify`, { token }) } finally { setTxtResolver(async () => []) }
}

test('deleting a company lets its domains go: no more approvals, and another company may have them', async () => {
  const { h, token, company } = await operator()
  const acme = await company('Acme')
  assert.equal((await verify(h, token, acme, 'acme.example')).status, 200)
  assert.equal(await companyForEmail(h.app, 'asha@acme.example'), acme)
  const other = await company('Other')
  assert.equal((await verify(h, token, other, 'acme.example')).status, 409, 'taken while Acme is here')

  assert.equal((await h.request('DELETE', `/api/admin/orgs/${acme}`, { token })).status, 200)
  assert.ok(!h.store.dump().some((r) => r.sk === 'DOMAIN#acme.example'), 'nothing is left of it')
  assert.equal(await companyForEmail(h.app, 'asha@acme.example'), null)
  assert.equal((await verify(h, token, other, 'acme.example')).status, 200)
  assert.equal(await companyForEmail(h.app, 'asha@acme.example'), other)
})

test('a domain left behind by a company deleted before this fix is nobody\'s', async () => {
  const { h, token, company } = await operator()
  await h.store.put({ pk: 'SYSTEM', sk: 'DOMAIN#old.example', orgId: crypto.randomUUID(), verifiedAt: new Date().toISOString() })
  assert.equal(await companyForEmail(h.app, 'asha@old.example'), null)
  await h.store.put({ pk: 'SYSTEM', sk: 'DOMAIN#old.example', orgId: crypto.randomUUID(), verifiedAt: new Date().toISOString() })
  assert.equal((await verify(h, token, await company('New'), 'old.example')).status, 200)
})

test('a suspended company vouches for nobody; a change made during its DNS check is kept', async () => {
  const { h, token, company } = await operator()
  const acme = await company('Acme')
  const res = await verify(h, token, acme, 'acme.example', () => h.request('PUT', `/api/admin/orgs/${acme}`, { token, body: { suspended: true, seatLimit: 7 } }))
  assert.equal(res.status, 200)
  const now = (await h.request('GET', `/api/admin/orgs/${acme}`, { token })).body
  assert.deepEqual([now['suspended'], now['seatLimit'], (now['domains'] as { verifiedAt?: string }[]).filter((d) => d.verifiedAt).length], [true, 7, 1])
  assert.equal(await companyForEmail(h.app, 'asha@acme.example'), null)
  await h.request('PUT', `/api/admin/orgs/${acme}`, { token, body: { suspended: false } })
  assert.equal(await companyForEmail(h.app, 'asha@acme.example'), acme)
})

// ── Share links ───────────────────────────────────────────────────────────

let n = 0
const newId = () => fixtureB64(`eighth-${++n}`, 16).replace(/=+$/, '')
const share = async (h: H, token: string, extra: Record<string, unknown> = {}) => {
  const id = newId()
  return { id, res: await h.request('POST', '/api/shares', { token, body: { id, blob: sealedBlob('s'), labelBlob: sealedBlob('l'), expiresIn: 7 * 86_400, maxViews: 1, ...extra } }) }
}

test('used and revoked links do not count towards the limit of live ones', async () => {
  const h = harness({ allowRegistration: true })
  const token = String((await h.request('POST', '/api/auth/register', { body: registration() })).body['accessToken'])
  const { id: first } = await share(h, token)
  const { id: second } = await share(h, token)
  // The rest straight into the store: thirty an hour is the other limit.
  const rows = h.store.dump()
  const meta = rows.find((r) => r.pk === `SHARE#${first}` && r.sk === 'META')!
  const index = rows.find((r) => r['shareId'] === first && r.pk.startsWith('USER#'))!
  for (let i = 2; i < SHARE_MAX_ACTIVE; i++) {
    const id = newId()
    await h.store.put({ ...meta, pk: `SHARE#${id}` })
    await h.store.put({ ...index, sk: index.sk.replace(first, id), shareId: id })
  }
  assert.equal((await share(h, token)).res.status, 409, 'a hundred live links is the most')
  assert.equal((await h.request('POST', `/api/shares/${first}/open`, { ip: '192.0.2.1' })).status, 200)
  assert.equal((await share(h, token)).res.status, 201, 'one was used up')
  assert.equal((await share(h, token)).res.status, 409)
  assert.equal((await h.request('DELETE', `/api/shares/${second}`, { token })).status, 200)
  assert.equal((await share(h, token)).res.status, 201, 'one was revoked, as the message asks')
})

test('a disabled account\'s links are shut, spend no view, and open again when it is enabled', async () => {
  const h = harness({ adminEmails: ['owner@example.com'], allowRegistration: true })
  const owner = String((await h.request('POST', '/api/auth/register', { body: registration({ email: 'owner@example.com', authKey: fixtureB64('owner') }) })).body['accessToken'])
  const me = (await h.request('POST', '/api/auth/register', { body: registration() })).body
  const { id } = await share(h, String(me['accessToken']))
  const reg = h.store.dump().find((r) => r['userId'] === me['userId'] && r.pk === 'SYSTEM' && r.sk.startsWith('USER#'))!
  await h.store.put({ ...reg, disabled: true })
  assert.equal((await h.request('POST', `/api/shares/${id}/open`, { ip: '192.0.2.1' })).status, 404)
  await h.store.put({ ...reg, disabled: false })
  assert.equal((await h.request('POST', `/api/shares/${id}/open`, { ip: '192.0.2.1' })).status, 200)
  assert.ok(owner)
})

// ── Travel mode and backups ───────────────────────────────────────────────

test('while a vault is away, backups are still made but none can be fetched or sent elsewhere', async () => {
  const h = harness()
  const token = String((await h.request('POST', '/api/auth/register', { body: registration() })).body['accessToken'])
  await h.request('PUT', '/api/vault/vaults/vault-work-0001', { token, body: { key: sealedBlob('k'), blob: sealedBlob('n') } })
  await h.request('PUT', '/api/vault/entries/entry-work-0001', { token, body: { blob: sealedBlob('w'), vaultId: 'vault-work-0001' } })
  await share(h, token)
  const config = { schedule: { frequency: 'daily', hour: 2, weekday: 0, tzOffsetMinutes: 0, keep: 5 }, destination: { type: 'server' } }
  assert.equal((await h.request('PUT', '/api/backups/config', { token, body: config })).status, 200)
  assert.equal((await h.request('POST', '/api/backups/run', { token })).status, 200)
  const copy = ((await h.request('GET', '/api/backups', { token })).body['copies'] as { id: string }[])[0]!.id

  await h.request('PUT', '/api/vault/travel', { token, body: { on: true, safe: ['personal'] } })
  const state = (await h.request('GET', '/api/backups', { token })).body
  assert.equal(state['away'], true)
  const run = await h.request('POST', '/api/backups/run', { token })
  assert.equal((run.body['run'] as { entries: number }).entries, 1, 'a backup made now is whole')
  for (const [method, path, body] of [['GET', `/api/backups/copies/${copy}`], ['GET', '/api/backups/latest'], ['PUT', '/api/backups/config', config]] as const) {
    const r = await h.request(method, path, { token, ...(body ? { body } : {}) })
    assert.equal(r.status, 403, `${method} ${path}`)
    assert.match(String(r.body['message']), /[Tt]ravel mode/)
  }
  const shares = (await h.request('GET', '/api/shares', { token })).body['shares'] as { labelBlob: string | null }[]
  assert.equal(shares[0]!.labelBlob, null, 'nor the names on share links')

  // Nothing is away when every vault is safe.
  await h.request('PUT', '/api/vault/travel', { token, body: { on: false } })
  await h.request('PUT', '/api/vault/travel', { token, body: { on: true, safe: ['personal', 'vault-work-0001'] } })
  assert.equal((await h.request('GET', `/api/backups/copies/${copy}`, { token })).status, 200)
})
