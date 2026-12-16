// Who keeps access when groups, roles and people change, and saves made from
// an old copy (product review, sixth pass G1–G6).

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  generateCollectionKey, generateIdentityKeyPair, generateOrgKey, sealCollectionKey, sealCollectionMeta, sealGroupMeta, sealOrgKey, sealOrgMeta, toBase64Url,
} from '@vault/crypto'

import { harness, registration, sealedBlob } from './harness.js'

type H = ReturnType<typeof harness>
const uuid = () => crypto.randomUUID()
const T0 = Date.UTC(2026, 8, 22, 12, 0, 0)
const SIG = 'A'.repeat(86)

async function person(h: H, email: string) {
  const keys = await generateIdentityKeyPair()
  const res = await h.request('POST', '/api/auth/register', { body: registration({ email, identity: { publicKey: toBase64Url(keys.publicKey), wrappedPrivateKey: sealedBlob(`${email}-pk`, 160) } }) })
  return { email, keys, token: String(res.body['accessToken']), userId: String(res.body['userId']) }
}
type P = Awaited<ReturnType<typeof person>>

/** Alice owns Acme with one collection; Bob and Carol are confirmed members. */
async function setup() {
  const h = harness({ allowRegistration: true })
  const [alice, bob, carol] = [await person(h, 'alice@example.test'), await person(h, 'bob@example.test'), await person(h, 'carol@example.test')]
  const orgId = uuid(), orgKey = generateOrgKey(), collKey = generateCollectionKey()
  const o = `/api/orgs/${orgId}`
  await h.request('POST', '/api/orgs', { token: alice.token, body: { id: orgId, hint: 'Acme', label: 'Alice', nameBlob: await sealOrgMeta(orgId, { name: 'Acme' }, orgKey), orgKeyBlob: await sealOrgKey(alice.keys.publicKey, orgKey, orgId) } })
  const collection = async (by: P) => {
    const id = uuid()
    const r = await h.request('POST', `${o}/collections`, { token: by.token, body: { id, nameBlob: await sealCollectionMeta(orgId, id, { name: 'Finance' }, orgKey), keyBlob: await sealCollectionKey(by.keys.publicKey, collKey, id, 1) } })
    assert.equal(r.status, 201)
    return id
  }
  const join = async (p: P, label: string) => {
    await h.request('POST', `${o}/invites`, { token: alice.token, body: { email: p.email, label } })
    await h.request('POST', `${o}/accept`, { token: p.token })
    await h.request('POST', `${o}/members/${p.userId}/confirm`, { token: alice.token, body: { orgKeyBlob: await sealOrgKey(p.keys.publicKey, orgKey, orgId) } })
  }
  await join(bob, 'Bob'); await join(carol, 'Carol')
  const collId = await collection(alice)
  const key = (p: P, id = collId) => sealCollectionKey(p.keys.publicKey, collKey, id, 1)
  const group = async (...people: P[]) => {
    const id = uuid()
    assert.equal((await h.request('POST', `${o}/groups`, { token: alice.token, body: { id, nameBlob: await sealGroupMeta(orgId, id, { name: 'Team' }, orgKey) } })).status, 201)
    for (const p of people) assert.equal((await h.request('PUT', `${o}/groups/${id}/members/${p.userId}`, { token: alice.token })).status, 200)
    return id
  }
  const giveGroup = async (groupId: string, set: string, people: P[], id = collId) =>
    h.request('PUT', `${o}/collections/${id}/groups/${groupId}`, { token: alice.token, body: { set, grants: await Promise.all(people.map(async (p) => ({ userId: p.userId, keyBlob: await key(p, id) }))) } })
  const give = async (p: P, body: Record<string, unknown>, by = alice, id = collId) =>
    h.request('PUT', `${o}/collections/${id}/access/${p.userId}`, { token: by.token, body: { keyBlob: await key(p, id), ...body } })
  const setOf = async (p: P, id = collId) => {
    const rows = (await h.request('GET', `${o}/collections`, { token: p.token })).body['collections'] as { id: string; access: { rights: { set: string }; until?: string } | null }[]
    return rows.find((c) => c.id === id)?.access?.rights.set ?? null
  }
  const events = async () => ((await h.request('GET', `${o}/events`, { token: alice.token })).body['events'] as { action: string }[]).map((e) => e.action)
  const del = (path: string, by = alice) => h.request('DELETE', `${o}${path}`, { token: by.token })
  return { h, o, alice, bob, carol, collId, collection, join, group, giveGroup, give, setOf, events, del, key }
}

test('changing what a group may do reaches the people in it', async () => {
  const { bob, group, giveGroup, setOf, events } = await setup()
  const g = await group(bob)
  assert.equal((await giveGroup(g, 'editor', [bob])).status, 200)
  assert.equal(await setOf(bob), 'editor')
  assert.equal((await giveGroup(g, 'use-only', [])).status, 200)
  assert.equal(await setOf(bob), 'use-only')
  assert.ok((await events()).includes('access.change-group'))
})

test('someone in two groups gets the most either gives, and keeps the other when one is taken away', async () => {
  const { h, o, alice, bob, collId, group, giveGroup, setOf, del } = await setup()
  const a = await group(bob), b = await group(bob)
  await giveGroup(a, 'editor', [bob])
  await giveGroup(b, 'viewer', [])
  assert.equal(await setOf(bob), 'editor')
  const r = await del(`/collections/${collId}/groups/${a}`)
  assert.deepEqual(r.body['rotationNeeded'], [], 'nobody lost the collection')
  assert.equal(await setOf(bob), 'viewer')
  // Out of the second one too: now it ends, and the key is due.
  assert.deepEqual((await del(`/groups/${b}/members/${bob.userId}`)).body['rotationNeeded'], [collId])
  assert.equal(await setOf(bob), null)
  // Joining a more generous group raises what another already gave.
  await h.request('PUT', `${o}/groups/${b}/members/${bob.userId}`, { token: alice.token })
  await giveGroup(b, 'viewer', [bob])
  const c = await group()
  await giveGroup(c, 'editor', [])
  await h.request('PUT', `${o}/groups/${c}/members/${bob.userId}`, { token: alice.token })
  assert.equal(await setOf(bob), 'editor')
})

test('a group never lowers or takes away what someone was given directly', async () => {
  const { bob, collId, group, giveGroup, give, setOf, del } = await setup()
  await give(bob, { set: 'manager' })
  const g = await group(bob)
  await giveGroup(g, 'viewer', [])
  assert.equal((await give(bob, { set: 'viewer', viaGroup: g })).body['kept'], true)
  assert.equal(await setOf(bob), 'manager')
  // Taking the direct access away leaves what the group gives, not nothing.
  const r = await del(`/collections/${collId}/access/${bob.userId}`)
  assert.equal(r.body['viaGroup'], g)
  assert.equal(await setOf(bob), 'viewer')
  assert.equal((await del(`/collections/${collId}/access/${bob.userId}`)).status, 409, 'group access ends with the group')
  await del(`/groups/${g}`)
  assert.equal(await setOf(bob), null)
})

test('a collection always keeps someone who can manage it', async () => {
  const { h, o, alice, bob, collId, group, giveGroup, give, setOf, del } = await setup()
  assert.equal((await del(`/collections/${collId}/access/${alice.userId}`)).status, 409)
  assert.equal((await give(alice, { set: 'viewer' })).status, 409)
  // A check-out that will end does not count as someone to manage it.
  await give(bob, { permission: 'manage', hours: 1 })
  assert.equal((await del(`/collections/${collId}/access/${alice.userId}`)).status, 409)
  await give(bob, { permission: 'manage', hours: null })
  assert.equal((await del(`/collections/${collId}/access/${alice.userId}`)).status, 200)
  // Bob is the last one now, so he cannot simply leave; removing him still works.
  assert.equal((await del(`/members/${bob.userId}`, bob)).status, 409)
  const row = ((await h.request('GET', `${o}/members`, { token: alice.token })).body['members'] as { userId: string; onlyManagerOf: string[] }[]).find((m) => m.userId === bob.userId)!
  assert.deepEqual(row.onlyManagerOf, [collId])
  assert.equal((await del(`/members/${bob.userId}`)).status, 200)
  // The same through a group.
  const { alice: a2, bob: b2, collId: c2, group: group2, giveGroup: gg2, del: del2 } = await setup()
  const g = await group2(b2)
  await gg2(g, 'manager', [b2])
  await del2(`/collections/${c2}/access/${a2.userId}`)
  assert.equal((await del2(`/groups/${g}/members/${b2.userId}`)).status, 409)
  assert.equal((await del2(`/groups/${g}`)).status, 409)
  void group; void giveGroup; void setOf
})

test('a manager cannot take the owner out of a collection or lower their access', async () => {
  const { alice, bob, collId, give, del } = await setup()
  await give(bob, { set: 'manager' })
  assert.equal((await del(`/collections/${collId}/access/${alice.userId}`, bob)).status, 403)
  assert.equal((await give(alice, { set: 'viewer' }, bob)).status, 403)
})

test('a changed permission keeps a check-out\'s end; a key sealed for an old version is refused', async () => {
  const { h, o, bob, collId, give } = await setup()
  await give(bob, { set: 'viewer', hours: 8 })
  const until = async () => ((await h.request('GET', `${o}/collections`, { token: bob.token })).body['collections'] as { id: string; access: { until?: string } }[]).find((c) => c.id === collId)!.access.until
  const end = await until()
  assert.ok(end)
  await give(bob, { set: 'editor' })
  assert.equal(await until(), end)
  await give(bob, { set: 'editor', hours: null })
  assert.equal(await until(), undefined)
  assert.equal((await give(bob, { set: 'editor', keyVersion: 2 })).status, 409)
})

test('the owner changes roles; a former admin\'s signature no longer counts as signed', async () => {
  const { h, o, alice, bob, carol, collection, give, events } = await setup()
  const role = (who: P, r: string, by = alice) => h.request('PUT', `${o}/members/${who.userId}`, { token: by.token, body: { role: r } })
  assert.equal((await role(carol, 'admin', bob)).status, 403)
  assert.equal((await role(bob, 'admin')).status, 200)
  const mine = await collection(bob)
  await give(alice, { set: 'manager', signature: SIG }, bob, mine)
  await give(carol, { set: 'viewer', signature: SIG }, bob, mine)
  const signed = async () => ((await h.request('GET', `${o}/collections/${mine}/access`, { token: alice.token })).body['access'] as { userId: string; signed: boolean }[]).find((a) => a.userId === carol.userId)!.signed
  assert.equal(await signed(), true)
  assert.equal((await role(bob, 'member')).status, 200)
  assert.equal(await signed(), false)
  const e = await events()
  assert.ok(e.includes('member.make-admin') && e.includes('member.make-member'))
})

test('requests and group access go with the person or collection; someone here is not invited again', async () => {
  const { h, o, alice, bob, collId, group, giveGroup, del, events } = await setup()
  const requests = async () => ((await h.request('GET', `${o}/requests`, { token: alice.token })).body['requests'] as unknown[]).length
  await h.request('POST', `${o}/collections/${collId}/request`, { token: bob.token, body: { reason: 'audit' } })
  assert.equal(await requests(), 1)
  const again = await h.request('POST', `${o}/invites`, { token: alice.token, body: { email: bob.email, label: 'Bob' } })
  assert.equal(again.status, 409)
  assert.match(String(again.body['message']), /already in this organization/)
  await del(`/members/${bob.userId}`)
  assert.equal(await requests(), 0)
  const g = await group()
  await giveGroup(g, 'viewer', [])
  await del(`/collections/${collId}`)
  const groups = (await h.request('GET', `${o}/groups`, { token: alice.token })).body['groups'] as { collections: unknown[] }[]
  assert.deepEqual(groups[0]!.collections, [])
  assert.equal(h.store.dump().filter((r) => r.sk.includes(collId) && !r.sk.startsWith('EVENT#')).length, 0, 'nothing that names the collection is left')
  const e = await events()
  for (const a of ['group.create', 'collection.delete', 'member.remove']) assert.ok(e.includes(a), a)
})

test('a save made from an old copy is refused, in a vault and in a collection', async () => {
  const { h, o, alice, collId } = await setup()
  for (const path of [`/api/vault/entries/${uuid()}`, `${o}/collections/${collId}/items/${uuid()}`]) {
    const put = (n: string, base?: string) => h.request('PUT', path, { token: alice.token, body: { blob: sealedBlob(n), keyVersion: 1, ...(base ? { base } : {}) } })
    const read = async () => {
      const r = path.startsWith('/api/vault') ? (await h.request('GET', '/api/vault', { token: alice.token })).body['entries'] : (await h.request('GET', `${o}/collections/${collId}/items`, { token: alice.token })).body['items']
      return (r as { blob: string; updatedAt: string }[])[0]
    }
    await put('one')
    const base = (await read())!.updatedAt
    h.setNow(T0 + 60_000)
    assert.equal((await put('two', base)).status, 200)
    h.setNow(T0 + 120_000)
    const stale = await put('three', base)
    assert.equal(stale.status, 409)
    assert.equal(stale.body['error'], 'changed_elsewhere')
    assert.equal((await read())!.blob, sealedBlob('two'), 'the newer one is kept')
    // Without a base (older apps) a save still goes through.
    assert.equal((await put('four')).status, 200)
    const now = (await read())!.updatedAt
    await h.request('DELETE', path, { token: alice.token })
    assert.equal((await put('five', now)).status, 409, 'deleted meanwhile')
    assert.equal(await read(), undefined)
    h.setNow(T0)
  }
})

test('history is not written from an old copy', async () => {
  const { h, alice } = await setup()
  const id = uuid()
  await h.request('PUT', `/api/vault/entries/${id}`, { token: alice.token, body: { blob: sealedBlob('one') } })
  const r = await h.request('POST', `/api/vault/history/${id}`, { token: alice.token, body: { blob: sealedBlob('old'), base: new Date(T0 - 1000).toISOString() } })
  assert.equal(r.status, 409)
  assert.deepEqual((await h.request('GET', `/api/vault/history/${id}`, { token: alice.token })).body['versions'], [])
})
