// The tenth review pass: running the server. What each action in the admin
// console really does, and who is told.

import test from 'node:test'
import assert from 'node:assert/strict'

import { dispatch } from '../src/app.js'
import { fixtureB64, harness, registration } from './harness.js'

type H = ReturnType<typeof harness>
type Row = Record<string, unknown>
const OWNER = 'owner@example.com'
let host = 1
const ip = () => `203.0.113.${host++ % 250}`
const settle = () => new Promise((r) => setTimeout(r, 30))

async function join(h: H, email: string, extra: Row = {}) {
  const r = await h.request('POST', '/api/auth/register', { ip: ip(), body: registration({ email, authKey: fixtureB64(email), ...extra }) })
  return { status: r.status, token: String(r.body['accessToken']), id: String(r.body['userId']) }
}
async function server(opts: Parameters<typeof harness>[0] = {}) {
  const h = harness({ adminEmails: [OWNER], allowRegistration: true, mail: true, ...opts })
  return { h, owner: (await join(h, OWNER)).token }
}
const settings = async (h: H, token: string) => (await h.request('GET', '/api/admin/settings', { token })).body as { registration: string; profile: Row; policy: Row; templates: Row }
const save = (h: H, token: string, body: Row) => h.request('PUT', '/api/admin/settings', { token, body })
const log = async (h: H, token: string, q = '') => (await h.request('GET', `/api/admin/audit${q}`, { token })).body['records'] as { action: string; detail: string | null; actorLabel: string | null }[]
const setRole = (h: H, owner: string, id: string, role: string) => h.request('PUT', `/api/admin/users/${id}/role`, { token: owner, body: { role } })

async function apiToken(h: H, owner: string, scopes: string[]) {
  const t = String((await h.request('POST', '/api/admin/tokens', { token: owner, body: { name: 'Directory', scopes, days: 90 } })).body['token'])
  return async (method: string, path: string, body?: unknown) => {
    const [rawPath, rawQueryString] = path.split('?') as [string, string | undefined]
    const res = await dispatch(h.app, { rawPath, ...(rawQueryString ? { rawQueryString } : {}), headers: { authorization: `Bearer ${t}` }, requestContext: { http: { method, sourceIp: '203.0.113.50' } }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: res.statusCode, body: (res.body ? JSON.parse(res.body) : {}) as Row }
  }
}

test('every email template an administrator writes is kept, and changing one leaves the others', async () => {
  const { h, owner } = await server()
  for (const kind of ['verify', 'vaultApproved', 'accountReset', 'invite', 'signIn']) {
    assert.equal((await save(h, owner, { templates: { [kind]: { subject: `Our ${kind}`, message: '' } } })).status, 200)
  }
  assert.deepEqual(Object.keys((await settings(h, owner)).templates).sort(), ['accountReset', 'invite', 'signIn', 'vaultApproved', 'verify'])
  await save(h, owner, { templates: { invite: { subject: '', message: '' } } })
  assert.deepEqual(Object.keys((await settings(h, owner)).templates).sort(), ['accountReset', 'signIn', 'vaultApproved', 'verify'])
})

test('settings change only what was sent, and what did not change is not recorded', async () => {
  const { h, owner } = await server()
  await save(h, owner, { policy: { requireTwoFactor: true } })
  await save(h, owner, { policy: { auditDays: 730 } })
  await save(h, owner, { profile: { name: 'Acme Vault' } })
  await save(h, owner, { profile: { supportEmail: 'it@example.com' } })
  const s = await settings(h, owner)
  assert.deepEqual([s.policy['requireTwoFactor'], s.policy['auditDays'], s.profile['name'], s.profile['supportEmail']], [true, 730, 'Acme Vault', 'it@example.com'])
  const before = (await log(h, owner)).length
  await save(h, owner, { policy: s.policy, profile: s.profile, registration: s.registration })
  assert.equal((await log(h, owner)).length, before)
  assert.equal((await save(h, owner, { registration: 'invite', policy: { auditDays: 3 } })).status, 400)
  assert.equal((await log(h, owner)).length, before, 'a refused request leaves no record')
  assert.equal((await settings(h, owner)).registration, 'closed')
})

test('an owner away from the allowed networks can still change another policy', async () => {
  const { h, owner } = await server()
  assert.equal((await h.request('PUT', '/api/admin/settings', { token: owner, ip: '10.1.2.3', body: { policy: { allowedNetworks: ['10.0.0.0/8'] } } })).status, 200)
  assert.equal((await h.request('PUT', '/api/admin/settings', { token: owner, ip: '198.51.100.7', body: { policy: { weeklyDigest: true } } })).status, 200)
  assert.equal((await h.request('PUT', '/api/admin/settings', { token: owner, ip: '198.51.100.7', body: { policy: { allowedNetworks: ['192.0.2.0/24'] } } })).status, 400)
})

test('an invitation keeps its role while registration is open, and works once', async () => {
  const { h, owner } = await server()
  const code = String((await h.request('POST', '/api/admin/invites', { token: owner, body: { label: 'Sam', role: 'support' } })).body['code'])
  const sam = await join(h, 'sam@example.com', { inviteCode: code })
  assert.equal(((await h.request('GET', `/api/admin/users/${sam.id}`, { token: owner })).body['user'] as Row)['role'], 'support')
  const other = await join(h, 'other@example.com', { inviteCode: code })
  assert.equal(((await h.request('GET', `/api/admin/users/${other.id}`, { token: owner })).body['user'] as Row)['role'], 'user', 'the code is spent')
  const listed = (await h.request('GET', '/api/admin/invites', { token: owner })).body['invites'] as Row[]
  assert.deepEqual([listed[0]!['status'], listed[0]!['usedByLabel'], listed[0]!['createdByLabel']], ['used', 'sam@example.com', OWNER])
  // Someone who works the desk sees invitations, not accounts.
  const seen = (await h.request('GET', '/api/admin/invites', { token: sam.token })).body['invites'] as Row[]
  assert.equal(seen[0]!['usedByLabel'], null)
})

test('a company invitation sent again is still a company invitation', async () => {
  const { h, owner } = await server({ edition: 'hosted' })
  const first = (await h.request('POST', '/api/admin/company-invites', { token: owner, body: { label: 'Acme' } })).body
  const again = await h.request('POST', `/api/admin/invites/${(first['invite'] as Row)['id']}/resend`, { token: owner, body: {} })
  const anita = await join(h, 'anita@example.com', { inviteCode: again.body['code'] })
  assert.equal((await h.request('GET', '/api/auth/me', { token: anita.token })).body['canCreateCompany'], true)
})

test('withdrawing an invitation: only one that exists, unused, and a staff one only by an owner', async () => {
  const { h, owner } = await server()
  const sam = await join(h, 'sam@example.com')
  await setRole(h, owner, sam.id, 'support')
  const make = async (body: Row) => (await h.request('POST', '/api/admin/invites', { token: owner, body })).body
  const staff = await make({ label: 'New admin', role: 'admin' })
  const plain = await make({ label: 'Cara' })
  const used = await make({ label: 'Dev' })
  await join(h, 'dev@example.com', { inviteCode: used['code'] })
  const drop = (token: string, inv: Row) => h.request('DELETE', `/api/admin/invites/${(inv['invite'] as Row)['id']}`, { token })
  assert.equal((await drop(sam.token, staff)).status, 403)
  assert.equal((await drop(sam.token, plain)).status, 200)
  assert.equal((await drop(sam.token, plain)).status, 404)
  assert.equal((await drop(owner, used)).status, 409)
  assert.equal((await drop(owner, staff)).status, 200)
  assert.deepEqual((await log(h, owner, '?action=invite.delete')).map((r) => r.detail).sort(), ['Cara', 'New admin'])
})

test('someone with an account is not invited again', async () => {
  const { h, owner } = await server()
  await join(h, 'asha@example.com')
  const one = await h.request('POST', '/api/admin/invites', { token: owner, body: { label: 'Asha', email: 'Asha@example.com' } })
  assert.equal(one.status, 409)
  const many = await h.request('POST', '/api/admin/invites/bulk', { token: owner, body: { people: [{ email: 'asha@example.com' }, { email: 'ben@example.com' }] } })
  assert.deepEqual((many.body['results'] as Row[]).map((r) => [r['email'], r['emailed'], Boolean(r['skipped'])]), [['asha@example.com', false, true], ['ben@example.com', true, false]])
  assert.equal(((await h.request('GET', '/api/admin/invites', { token: owner })).body['invites'] as Row[]).length, 1)
})

test('the person is told when staff change their account, and no administrator is named', async () => {
  const { h, owner } = await server()
  const asha = await join(h, 'asha@example.com', { account: { salt: fixtureB64('account-salt', 16), m: 19_456, t: 2, p: 1, proof: fixtureB64('account-proof') } })
  const told = async (act: () => Promise<{ status: number }>) => {
    const n = h.outbox.length
    assert.equal((await act()).status, 200)
    await settle()
    return h.outbox.slice(n).filter((m) => m.to === 'asha@example.com')
  }
  const put = (path: string, body: Row) => () => h.request('PUT', `/api/admin/users/${asha.id}/${path}`, { token: owner, body })
  const post = (path: string, body?: Row) => () => h.request('POST', `/api/admin/users/${asha.id}/${path}`, { token: owner, ...(body ? { body } : {}) })
  const role = await told(put('role', { role: 'support' }))
  assert.match(role[0]!.text, /You are now support staff\./)
  assert.ok(!role[0]!.text.includes(OWNER))
  assert.match((await told(post('reset-account-password')))[0]!.subject, /account password was cleared/)
  assert.equal((await told(post('reset-2fa'))).length, 0, 'there was none to turn off')
  assert.equal((await told(post('revoke-sessions'))).length, 0)
  assert.match((await told(put('disabled', { disabled: true })))[0]!.subject, /was disabled/)
  assert.equal((await told(put('disabled', { disabled: true }))).length, 0, 'disabled already')
  assert.match((await told(put('disabled', { disabled: false })))[0]!.subject, /enabled again/)

  const back = String((await h.request('POST', '/api/auth/login', { ip: ip(), body: { email: 'asha@example.com', authKey: fixtureB64('asha@example.com') } })).body['accessToken'])
  const events = (await h.request('GET', '/api/activity', { token: back })).body['events'] as { kind: string; ip: string }[]
  const staff = events.filter((e) => e.kind.startsWith('staff-'))
  assert.deepEqual(staff.map((e) => e.kind).sort(), ['staff-disabled', 'staff-enabled', 'staff-reset-account-password', 'staff-role', 'staff-signed-out'])
  assert.ok(staff.every((e) => !e.ip), 'the administrator’s address is not shown')

  assert.match((await told(post('delete', { confirm: asha.id })))[0]!.subject, /was deleted/)
  const actions = (await log(h, owner, '?action=user.')).map((r) => `${r.action} ${r.detail ?? ''}`.trim()).sort()
  // Nothing for the two-factor reset and the second disable, which changed nothing.
  assert.deepEqual(actions, ['user.delete asha@example.com', 'user.disable', 'user.enable', 'user.reset-account-password', 'user.revoke-sessions', 'user.role user → support'])
})

test('disabling an account asks for the master password again after ten minutes', async () => {
  const { h, owner } = await server()
  const asha = await join(h, 'asha@example.com')
  h.setNow(Date.UTC(2026, 8, 22, 12, 11, 0))
  assert.equal((await h.request('PUT', `/api/admin/users/${asha.id}/disabled`, { token: owner, body: { disabled: true } })).body['error'], 'reauth_required')
})

test('the other administrators are told about API tokens and staff invitations', async () => {
  const { h, owner } = await server()
  const ada = await join(h, 'ada@example.com')
  await setRole(h, owner, ada.id, 'admin')
  await settle()
  const n = h.outbox.length
  const call = await apiToken(h, owner, ['users.write', 'invites.write'])
  await h.request('POST', '/api/admin/invites', { token: owner, body: { label: 'New viewer', role: 'viewer' } })
  await h.request('POST', '/api/admin/invites', { token: owner, body: { label: 'Plain' } })
  const asha = await join(h, 'asha@example.com')
  assert.equal((await call('POST', `/api/admin/users/${asha.id}/delete`, { confirm: asha.id })).status, 200)
  await settle()
  const mail = h.outbox.slice(n).filter((m) => m.to === 'ada@example.com').map((m) => m.text)
  assert.equal(mail.length, 3, mail.join('\n---\n'))
  assert.ok(mail.some((t) => /made the API token "Directory"/.test(t)))
  assert.ok(mail.some((t) => /invited New viewer to join as a viewer/.test(t)))
  assert.ok(mail.some((t) => /^API token "Directory" deleted the account asha@example\.com/.test(t)))
})

test('the audit log downloads what the filters match, with the names of the page, and records it', async () => {
  const { h, owner } = await server()
  const asha = await join(h, 'asha@example.com')
  const call = await apiToken(h, owner, ['users.write'])
  await call('PUT', `/api/admin/users/${asha.id}/label`, { label: '\tAsha' })
  await h.request('PUT', `/api/admin/users/${asha.id}/label`, { token: owner, body: { label: '@Asha' } })
  const csv = (await h.request('GET', '/api/admin/audit/export?format=csv&action=user.label', { token: owner })).raw
  const lines = csv.split('\r\n')
  assert.equal(lines.length, 3)
  assert.ok(lines.slice(1).every((l) => l.includes('user.label')))
  assert.match(csv, /'@Asha/)
  assert.match(csv, /API token/)
  assert.match(csv, /owner@example\.com/)
  assert.deepEqual((await log(h, owner, '?action=audit.')).map((r) => r.detail), ['2 as CSV · action=user.label'])
})

test('"Needs attention" opens exactly the accounts it counted', async () => {
  const { h, owner } = await server()
  const ids = []
  for (const who of ['a', 'b', 'c', 'd']) ids.push(await join(h, `${who}@example.com`))
  await setRole(h, owner, ids[0]!.id, 'viewer')
  await h.request('PUT', `/api/admin/users/${ids[1]!.id}/disabled`, { token: owner, body: { disabled: true } })
  await save(h, owner, { policy: { requireTwoFactor: true } })
  const items = (await h.request('GET', '/api/admin/insights', { token: owner })).body['attention'] as { id: string; count: number; go: Row }[]
  assert.ok(items.length >= 3)
  for (const a of items.filter((x) => x.go['tab'] === 'users')) {
    const { tab: _t, ...go } = a.go
    const q = new URLSearchParams(go as Record<string, string>).toString()
    assert.equal((await h.request('GET', `/api/admin/users?${q}`, { token: owner })).body['total'], a.count, a.id)
  }
  assert.equal(items.find((a) => a.id === 'staff-2fa')!.count, 2)
})

test('test messages are limited, and the address they went to is recorded', async () => {
  const { h, owner } = await server()
  for (let i = 0; i < 10; i++) assert.equal((await h.request('POST', '/api/admin/mail/test', { token: owner, body: { to: 'me@example.com' } })).status, 200)
  assert.equal((await h.request('POST', '/api/admin/mail/test', { token: owner, body: { to: 'me@example.com' } })).status, 429)
  assert.equal((await log(h, owner, '?action=mail.test'))[0]!.detail, 'me@example.com')
})

const PATCH = (active: boolean) => ({ schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: active }] })
const inviteCodeFor = (h: H, email: string) => /enter the code: (\S+)/.exec(h.outbox.filter((m) => m.to === email).at(-1)!.text)![1]!

test('SCIM: a directory can still withdraw an invitation that staff sent again', async () => {
  const { h, owner } = await server()
  const call = await apiToken(h, owner, ['scim'])
  const made = await call('POST', '/api/scim/v2/Users', { userName: 'new@example.com' })
  const inv = ((await h.request('GET', '/api/admin/invites', { token: owner })).body['invites'] as Row[])[0]!
  const code = String((await h.request('POST', `/api/admin/invites/${inv['id']}/resend`, { token: owner, body: {} })).body['code'])
  h.app.allowRegistration = false
  await save(h, owner, { registration: 'invite' })
  assert.equal((await call('PATCH', `/api/scim/v2/Users/${made.body['id']}`, PATCH(false))).status, 200)
  assert.equal((await join(h, 'new@example.com', { inviteCode: code })).status, 403, 'the code ended with it')
})

test('SCIM: a person keeps the id and externalId the directory knows after they join', async () => {
  const { h, owner } = await server()
  const call = await apiToken(h, owner, ['scim'])
  const made = await call('POST', '/api/scim/v2/Users', { userName: 'new@example.com', externalId: 'ext-7' })
  await settle()
  // They joined with another address: still the person the directory invited.
  const joined = await join(h, 'personal@example.com', { inviteCode: inviteCodeFor(h, 'new@example.com') })
  const id = String(made.body['id'])
  const seen = await call('GET', `/api/scim/v2/Users/${id}`)
  assert.deepEqual([seen.status, seen.body['id'], seen.body['externalId'], seen.body['userName']], [200, id, 'ext-7', 'new@example.com'])
  assert.equal((await call('GET', `/api/scim/v2/Users?filter=${encodeURIComponent('externalId eq "ext-7"')}`)).body['totalResults'], 1)
  assert.equal((await call('POST', '/api/scim/v2/Users', { userName: 'personal@example.com' })).status, 409)
  assert.equal((await call('PATCH', `/api/scim/v2/Users/${id}`, PATCH(false))).body['active'], false)
  assert.equal((await h.request('GET', '/api/vault', { token: joined.token })).status, 401, 'signed out')
  assert.equal((await call('GET', `/api/scim/v2/Users/${joined.id}`)).body['id'], id, 'their account id works too')
})

test('SCIM: an invitation that ran out, or that staff withdrew, can be sent again by the directory', async () => {
  const { h, owner } = await server()
  const call = await apiToken(h, owner, ['scim'])
  const first = await call('POST', '/api/scim/v2/Users', { userName: 'new@example.com' })
  assert.equal((await call('POST', '/api/scim/v2/Users', { userName: 'new@example.com' })).status, 409)
  const inv = ((await h.request('GET', '/api/admin/invites', { token: owner })).body['invites'] as Row[])[0]!
  await h.request('DELETE', `/api/admin/invites/${inv['id']}`, { token: owner })
  assert.equal((await call('GET', `/api/scim/v2/Users/${first.body['id']}`)).status, 404)
  assert.equal((await call('POST', '/api/scim/v2/Users', { userName: 'new@example.com' })).status, 201)
  h.setNow(Date.UTC(2026, 9, 23, 12, 0, 1))
  assert.equal((await call('POST', '/api/scim/v2/Users', { userName: 'new@example.com' })).status, 201)
})
