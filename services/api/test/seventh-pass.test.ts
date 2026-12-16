// Seventh review pass: sign-ins that survive a lost answer or a refusal
// without looking stolen, emergency access from start to end, and the service
// desk's loose ends.

import test from 'node:test'
import assert from 'node:assert/strict'

import { emailDigest } from '../src/identity.js'
import { fixtureB64, harness, registration, sealedBlob } from './harness.js'

type H = ReturnType<typeof harness>
const EMAIL = 'person@example.com'
const AUTH = fixtureB64('auth-key')
const PROOF = fixtureB64('account-proof')
const ACCOUNT = { salt: fixtureB64('account-salt', 16), m: 19_456, t: 2, p: 1, proof: PROOF }

async function person(h: H, email: string, extra: Record<string, unknown> = {}) {
  const r = await h.request('POST', '/api/auth/register', { body: registration({ email, ...extra }) })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  return { token: String(r.body['accessToken']), refresh: String(r.body['refreshToken']), userId: String(r.body['userId']), account: String(r.body['accountToken'] ?? '') }
}
const refresh = (h: H, refreshToken: unknown, ip?: string) => h.request('POST', '/api/auth/refresh', { body: { refreshToken }, ...(ip ? { ip } : {}) })
const unlock = (h: H, accountToken: unknown, authKey = AUTH) => h.request('POST', '/api/auth/unlock', { body: { accountToken, authKey } })
const signIn = (h: H, email: string) => h.request('POST', '/api/auth/login', { body: { email, authKey: AUTH } })
const notes = async (h: H, token: string) => ((await h.request('GET', '/api/notifications', { token })).body['notes'] as { kind: string; data: Record<string, unknown> }[])

// ── Sign-ins ──────────────────────────────────────────────────────────────

test('a renewal whose answer was lost can be asked for again, once the token holder is the same', async () => {
  const h = harness()
  const a = await person(h, EMAIL)
  const other = await signIn(h, EMAIL)
  const lost = await refresh(h, a.refresh)
  const again = await refresh(h, a.refresh)
  assert.equal(again.status, 200, 'the device never got the first answer')
  assert.equal((await refresh(h, other.body['refreshToken'])).status, 200, 'other devices are left alone')
  // Only one of the two answers works; the other, used, is a copy.
  assert.equal((await refresh(h, lost.body['refreshToken'])).status, 401)
  assert.equal((await refresh(h, again.body['refreshToken'])).status, 401, 'and then everything ends')
})

test('the minute does not bring back a session that was signed out', async () => {
  const h = harness()
  const a = await person(h, EMAIL)
  await refresh(h, a.refresh)
  // Locked while renewing: the vault signs out with the old token.
  await h.request('POST', '/api/auth/signout', { body: { refreshToken: a.refresh } })
  assert.equal((await h.request('GET', '/api/auth/me', { token: a.token })).status, 401, 'the session that replaced it ended')
  assert.equal((await refresh(h, a.refresh)).status, 401)

  const b = await signIn(h, EMAIL)
  const other = await signIn(h, EMAIL)
  const next = await refresh(h, b.body['refreshToken'])
  await h.request('POST', '/api/auth/logout', { token: String(next.body['accessToken']), body: { all: true } })
  assert.equal((await refresh(h, b.body['refreshToken'])).status, 401, 'signing out everywhere is final')
  assert.equal((await refresh(h, other.body['refreshToken'])).status, 401)
})

test('retries do not stretch the minute', async () => {
  const h = harness()
  const a = await person(h, EMAIL)
  for (const wait of [0, 40_000]) { h.setNow(h.app.now() + wait); assert.equal((await refresh(h, a.refresh)).status === 200, true) }
  h.setNow(h.app.now() + 40_000)
  // The first use was the refresh at 0; the second extended nothing.
  assert.equal((await refresh(h, a.refresh)).status, 401)
})

test('too many tries, or the wrong network, does not turn the next try into a theft', async () => {
  const h = harness()
  const a = await person(h, EMAIL, { account: ACCOUNT })
  const other = await h.request('POST', '/api/auth/account/login', { body: { email: EMAIL, accountProof: PROOF } })
  let token: unknown = a.account
  let last = 0
  for (let i = 0; i < 14 && last !== 429; i++) {
    const r = await unlock(h, token, fixtureB64('wrong'))
    last = r.status
    if (r.body['accountToken']) token = r.body['accountToken']
  }
  assert.equal(last, 429)
  assert.equal((await unlock(h, token)).status, 429, 'still too many')
  h.setNow(h.app.now() + 16 * 60_000)
  assert.equal((await unlock(h, token)).status, 200, 'the same sign-in works once the wait is over')
  assert.equal((await unlock(h, other.body['accountToken'])).status, 200, 'and the other device was never signed out')
})

test('a renewal refused for its network leaves the session as it was', async () => {
  const h = harness({ adminEmails: ['boss@example.test'] })
  const boss = await person(h, 'boss@example.test')
  const a = await person(h, EMAIL)
  const settings = (await h.request('GET', '/api/admin/settings', { token: boss.token })).body
  const r = await h.request('PUT', '/api/admin/settings', { token: boss.token, body: { policy: { ...(settings['policy'] as object), allowedNetworks: ['203.0.113.0/24'] } } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal((await refresh(h, a.refresh, '198.51.100.9')).status, 403)
  assert.equal((await refresh(h, a.refresh)).status, 200, 'back on the right network')
})

test('a lost answer to an unlock can be asked for again too', async () => {
  const h = harness()
  const a = await person(h, EMAIL, { account: ACCOUNT })
  await unlock(h, a.account)
  assert.equal((await h.request('POST', '/api/auth/account/session', { body: { accountToken: a.account } })).status, 200, 'the browser is not told it was signed out')
  assert.equal((await unlock(h, a.account)).status, 200)
  h.setNow(h.app.now() + 61_000)
  assert.equal((await unlock(h, a.account)).status, 401, 'a minute later it is a copy')
})

test('a new master password keeps the name this device was given', async () => {
  const h = harness()
  const a = await person(h, EMAIL)
  const sid = ((await h.request('GET', '/api/sessions', { token: a.token })).body['sessions'] as { id: string }[])[0]!.id
  await h.request('PUT', `/api/sessions/${sid}/name`, { token: a.token, body: { name: 'Work laptop' } })
  const r = await h.request('POST', '/api/auth/change-password', { token: a.token, body: { currentAuthKey: AUTH, newAuthKey: fixtureB64('new'), kdf: registration()['kdf'], wrappedVaultKey: sealedBlob('w', 48) } })
  assert.equal(r.status, 200)
  const rows = (await h.request('GET', '/api/sessions', { token: String(r.body['accessToken']) })).body['sessions'] as { id: string; name?: string }[]
  assert.deepEqual(rows.map((x) => x.name), ['Work laptop'])
  assert.notEqual(rows[0]!.id, sid, 'but it is a new session: old access tokens are dead')
  assert.equal((await h.request('GET', '/api/auth/me', { token: a.token })).status, 401)
})

// ── Emergency access ──────────────────────────────────────────────────────

const identity = (label: string) => ({ identity: { publicKey: '', wrappedPrivateKey: sealedBlob(`${label}-pk`, 160) } })
async function contact(h: H, email: string) {
  const { generateIdentityKeyPair, toBase64Url } = await import('@vault/crypto')
  const keys = await generateIdentityKeyPair()
  const id = identity(email); id.identity.publicKey = toBase64Url(keys.publicKey)
  return { ...(await person(h, email, id)), keys }
}
async function trusted(h: H) {
  const { generateVaultKey, sealEmergencyKey } = await import('@vault/crypto')
  const asha = await contact(h, 'asha@example.test')
  const ravi = await contact(h, 'ravi@example.test')
  const id = String((await h.request('POST', '/api/emergency', { token: asha.token, body: { email: 'ravi@example.test', label: 'Ravi', fromName: 'Asha', waitDays: 3 } })).body['id'])
  await h.request('POST', `/api/emergency/${id}/accept`, { token: ravi.token })
  const c = await h.request('POST', `/api/emergency/${id}/confirm`, { token: asha.token, body: { keyBlob: await sealEmergencyKey(ravi.keys.publicKey, generateVaultKey(), id) } })
  assert.equal(c.status, 200, JSON.stringify(c.body))
  return { asha, ravi, id }
}

test('both people are told at each step, and the owner by email when access is requested', async () => {
  const h = harness({ mail: true })
  const { asha, ravi, id } = await trusted(h)
  await h.request('POST', `/api/emergency/${id}/request`, { token: ravi.token })
  const mail = h.outbox.find((m) => m.subject.includes('Emergency access'))!
  assert.equal(mail.to, 'asha@example.test')
  assert.match(mail.text, /Ravi.*\n\n.*read-only view.*25 Sep 2026[\s\S]*\/app\/settings\/emergency/)
  await h.request('POST', `/api/emergency/${id}/approve`, { token: asha.token })
  await h.request('POST', `/api/emergency/${id}/reject`, { token: asha.token })
  // Newest first; the same moment in a test, so compared as sets.
  assert.deepEqual((await notes(h, asha.token)).map((n) => n.kind).sort(), ['emergency-accepted', 'emergency-request'])
  assert.deepEqual((await notes(h, ravi.token)).map((n) => n.kind).sort(), ['emergency-approved', 'emergency-confirmed', 'emergency-invite', 'emergency-stopped'])
})

test('access that is open can be stopped, whether approved or after the wait', async () => {
  const h = harness()
  const { asha, ravi, id } = await trusted(h)
  const open = (token: string) => h.request('GET', `/api/emergency/${id}/vault`, { token })
  await h.request('POST', `/api/emergency/${id}/request`, { token: ravi.token })
  await h.request('POST', `/api/emergency/${id}/approve`, { token: asha.token })
  assert.equal((await open(ravi.token)).status, 200)
  assert.equal((await h.request('POST', `/api/emergency/${id}/reject`, { token: asha.token })).status, 200)
  assert.equal((await open(ravi.token)).status, 403)

  await h.request('POST', `/api/emergency/${id}/request`, { token: ravi.token })
  h.setNow(h.app.now() + 4 * 86_400_000)
  const [a, r] = [String((await signIn(h, 'asha@example.test')).body['accessToken']), String((await signIn(h, 'ravi@example.test')).body['accessToken'])]
  assert.equal((await open(r)).status, 200)
  assert.equal((await h.request('POST', `/api/emergency/${id}/reject`, { token: a })).status, 200)
  assert.equal((await open(r)).status, 403)
})

test('attached files open with access, and not before', async () => {
  const h = harness()
  const { asha, ravi, id } = await trusted(h)
  const file = crypto.randomUUID()
  await h.request('PUT', `/api/attachments/${file}`, { token: asha.token, body: { blob: sealedBlob('file', 200) } })
  const get = (token: string) => h.request('GET', `/api/emergency/${id}/attachments/${file}`, { token })
  assert.equal((await get(ravi.token)).status, 403)
  await h.request('POST', `/api/emergency/${id}/request`, { token: ravi.token })
  assert.equal((await get(ravi.token)).status, 403, 'still waiting')
  await h.request('POST', `/api/emergency/${id}/approve`, { token: asha.token })
  assert.equal((await get(ravi.token)).body['blob'], sealedBlob('file', 200))
  const eve = await person(h, 'eve@example.test')
  assert.equal((await get(eve.token)).status, 404)
})

test('an invitation can be declined, and a contact can leave; the owner is told', async () => {
  const h = harness()
  const asha = await contact(h, 'asha@example.test')
  const ravi = await contact(h, 'ravi@example.test')
  const eve = await contact(h, 'eve@example.test')
  const invite = async () => (await h.request('POST', '/api/emergency', { token: asha.token, body: { email: 'ravi@example.test', label: 'Ravi', fromName: 'Asha', waitDays: 3 } }))
  const first = String((await invite()).body['id'])
  assert.equal((await invite()).status, 409, 'not the same person twice')
  assert.equal((await h.request('POST', `/api/emergency/${first}/decline`, { token: eve.token })).status, 404)
  assert.equal((await h.request('POST', `/api/emergency/${first}/decline`, { token: ravi.token })).status, 200)
  const state = async () => ({
    mine: ((await h.request('GET', '/api/emergency', { token: asha.token })).body['grants'] as unknown[]).length,
    ...(await h.request('GET', '/api/emergency/trusted', { token: ravi.token })).body,
  })
  assert.deepEqual(await state(), { mine: 0, invitations: [], grants: [] })
  const second = String((await invite()).body['id'])
  await h.request('POST', `/api/emergency/${second}/accept`, { token: ravi.token })
  assert.equal((await h.request('POST', `/api/emergency/${second}/decline`, { token: ravi.token })).status, 200)
  assert.deepEqual(await state(), { mine: 0, invitations: [], grants: [] })
  assert.equal((await notes(h, asha.token)).filter((n) => n.kind === 'emergency-left' && n.data['who'] === 'Ravi').length, 2)
})

test('deleting an account takes its emergency access with it, on both sides', async () => {
  const h = harness()
  const { asha, ravi } = await trusted(h)
  const meera = await contact(h, 'meera@example.test')
  await h.request('POST', '/api/emergency', { token: ravi.token, body: { email: 'meera@example.test', label: 'Meera', fromName: 'Ravi', waitDays: 3 } })
  const del = await h.request('POST', '/api/account/delete', { token: ravi.token, body: { confirm: 'DELETE', currentAuthKey: AUTH } })
  assert.equal(del.status, 200, JSON.stringify(del.body))
  assert.deepEqual((await h.request('GET', '/api/emergency', { token: asha.token })).body['grants'], [], 'nobody relies on a contact who is gone')
  assert.ok((await notes(h, asha.token)).some((n) => n.kind === 'emergency-left'))
  assert.deepEqual((await h.request('GET', '/api/emergency/trusted', { token: meera.token })).body['invitations'], [])
  assert.equal(JSON.stringify(h.store.dump()).includes(`"grantorId":"${ravi.userId}"`), false)
})

test('a contact who is turned down cannot ask all day', async () => {
  const h = harness()
  const { asha, ravi, id } = await trusted(h)
  const codes: number[] = []
  for (let i = 0; i < 4; i++) {
    codes.push((await h.request('POST', `/api/emergency/${id}/request`, { token: ravi.token })).status)
    await h.request('POST', `/api/emergency/${id}/reject`, { token: asha.token })
  }
  assert.deepEqual(codes, [200, 200, 200, 429])
})

test('declining does not invite a flood of invitations', async () => {
  const h = harness()
  const asha = await contact(h, 'asha@example.test')
  const ravi = await contact(h, 'ravi@example.test')
  let last = 0
  for (let i = 0; i < 21; i++) {
    const r = await h.request('POST', '/api/emergency', { token: asha.token, body: { email: 'ravi@example.test', label: 'Ravi', fromName: 'Asha', waitDays: 3 } })
    last = r.status
    if (last === 201) await h.request('POST', `/api/emergency/${String(r.body['id'])}/decline`, { token: ravi.token })
  }
  assert.equal(last, 429)
})

// ── Service desk ──────────────────────────────────────────────────────────

async function desk(h: H) {
  h.app.adminDigests = new Set([emailDigest('boss@example.test', h.app.config.pepper)])
  const boss = await person(h, 'boss@example.test')
  const list = async () => (await h.request('GET', '/api/admin/desk', { token: boss.token })).body['tickets'] as { id: string; status: string; closedAt: string | null; invited: boolean; requester: Record<string, unknown> }[]
  return { boss, list }
}
const ask = (h: H, kind: string, email: string) => h.request('POST', '/api/desk/requests', { body: { kind, name: 'Riya', email } })

test('approving twice replaces the invitation instead of leaving two that work', async () => {
  const h = harness()
  const { boss, list } = await desk(h)
  await ask(h, 'access', 'riya@example.test')
  const t = (await list())[0]!
  assert.equal(t.invited, false)
  const approve = async () => String((await h.request('POST', `/api/admin/desk/${t.id}/approve`, { token: boss.token, body: {} })).body['code'])
  const [first, second] = [await approve(), await approve()]
  assert.equal((await list())[0]!.invited, true)
  h.app.allowRegistration = false
  await h.request('PUT', '/api/admin/settings', { token: boss.token, body: { registration: 'invite' } })
  const join = (inviteCode: string) => h.request('POST', '/api/auth/register', { body: registration({ email: 'riya@example.test', inviteCode }) })
  assert.equal((await join(first)).status, 403)
  assert.equal((await join(second)).status, 201)
})

test('an access request from someone who already has an account is not answered with an invitation', async () => {
  const h = harness()
  const { boss, list } = await desk(h)
  await person(h, 'riya@example.test')
  await ask(h, 'access', 'riya@example.test')
  const r = await h.request('POST', `/api/admin/desk/${(await list())[0]!.id}/approve`, { token: boss.token, body: {} })
  assert.equal(r.status, 409)
  assert.match(String(r.body['message']), /already has an account/)
})

test('people without an account are not told to reply, and signed-in people are told in the app', async () => {
  const h = harness({ mail: true })
  const { boss, list } = await desk(h)
  await ask(h, 'access', 'riya@example.test')
  const resolve = (id: string) => h.request('PUT', `/api/admin/desk/${id}`, { token: boss.token, body: { status: 'resolved' } })
  await resolve((await list())[0]!.id)
  assert.match(h.outbox.at(-1)!.text, /from the sign-in page/)
  assert.doesNotMatch(h.outbox.at(-1)!.text, /will reopen/)

  // No email wanted: the bell is the only way they would know.
  const member = await person(h, 'member@example.test')
  const id = ((await h.request('POST', '/api/desk/tickets', { token: member.token, body: { subject: 'Import', message: 'Failed' } })).body['ticket'] as { id: string }).id
  await h.request('POST', `/api/admin/desk/${id}/messages`, { token: boss.token, body: { body: 'secret note', internal: true } })
  assert.deepEqual(await notes(h, member.token), [], 'internal notes say nothing')
  await h.request('POST', `/api/admin/desk/${id}/messages`, { token: boss.token, body: { body: 'Which file?' } })
  await resolve(id)
  assert.deepEqual((await notes(h, member.token)).map((n) => [n.kind, n.data['resolved'] === true]).sort(), [['support-reply', false], ['support-reply', true]])
})

test('tickets go only to people who work the desk, and reopening clears the closing date', async () => {
  const h = harness()
  const { boss, list } = await desk(h)
  const member = await person(h, 'member@example.test')
  await ask(h, 'access', 'riya@example.test')
  const id = (await list())[0]!.id
  const put = (body: unknown) => h.request('PUT', `/api/admin/desk/${id}`, { token: boss.token, body })
  assert.equal((await put({ assignee: member.userId })).status, 400)
  assert.equal((await put({ assignee: boss.userId })).status, 200)
  await put({ status: 'closed' })
  assert.ok((await list())[0]!.closedAt)
  await put({ status: 'open' })
  assert.equal((await list())[0]!.closedAt, null)
})

test('turning off two-factor from a ticket asks for the master password, as in Users', async () => {
  const h = harness()
  const { boss, list } = await desk(h)
  await person(h, 'member@example.test')
  await ask(h, 'signin', 'member@example.test')
  const id = (await list())[0]!.id
  h.setNow(h.app.now() + 11 * 60_000)
  const r = await h.request('POST', `/api/admin/desk/${id}/reset-2fa`, { token: boss.token })
  assert.equal(r.status, 403)
  assert.equal(r.body['error'], 'reauth_required')
  await h.request('POST', '/api/auth/reauth', { token: boss.token, body: { authKey: AUTH } })
  assert.equal((await h.request('POST', `/api/admin/desk/${id}/reset-2fa`, { token: boss.token })).status, 200)
})

test('deleting an account closes its tickets and erases who asked', async () => {
  const h = harness()
  const { list } = await desk(h)
  const member = await person(h, 'member@example.test')
  await h.request('POST', '/api/desk/tickets', { token: member.token, body: { subject: 'Help', message: 'Hi', email: 'member@example.test' } })
  assert.equal((await h.request('POST', '/api/account/delete', { token: member.token, body: { confirm: 'DELETE', currentAuthKey: AUTH } })).status, 200)
  const t = (await list())[0]!
  assert.equal(t.status, 'closed')
  assert.deepEqual(t.requester, { userId: null, name: 'Deleted account', email: null, emailErased: true })
})
