// The roles page reads the server's one permission table and counts who holds
// each role; only staff who may see accounts may read it.

import test from 'node:test'
import assert from 'node:assert/strict'

import { fixtureB64, harness, registration } from './harness.js'

const OWNER = 'owner@example.com'

test('roles list each permission set from the server table and count holders', async () => {
  const h = harness({ adminEmails: [OWNER], allowRegistration: true })
  const reg = (email: string, i: number) => h.request('POST', '/api/auth/register', { ip: `198.51.100.${i}`, body: registration({ email, authKey: fixtureB64(email) }) })
  const owner = String((await reg(OWNER, 1)).body['accessToken'])
  const sam = (await reg('sam@example.com', 2)).body
  await reg('una@example.com', 3)
  assert.equal((await h.request('PUT', `/api/admin/users/${sam['userId']}/role`, { token: owner, body: { role: 'support' } })).status, 200)

  const res = await h.request('GET', '/api/admin/roles', { token: owner })
  assert.equal(res.status, 200)
  const roles = res.body['roles'] as { role: string; permissions: string[]; count: number; grantable: boolean }[]
  assert.deepEqual(roles.map((r) => r.role), ['owner', 'admin', 'support', 'marketing', 'viewer', 'user'])
  const by = Object.fromEntries(roles.map((r) => [r.role, r]))
  assert.deepEqual([by['owner']!.count, by['support']!.count, by['user']!.count, by['admin']!.count], [1, 1, 1, 0])
  assert.equal(by['owner']!.grantable, false, 'owners come from the host configuration')
  assert.equal(by['admin']!.grantable, true)
  assert.ok(by['owner']!.permissions.includes('roles.write'))
  assert.ok(!by['admin']!.permissions.includes('roles.write'), 'an admin cannot change roles')
  assert.deepEqual(by['support']!.permissions, ['desk.read', 'desk.write', 'invites.read', 'invites.write'])
  assert.deepEqual(by['user']!.permissions, [])
  assert.equal((res.body['permissions'] as string[]).length, 13)

  // Support cannot see accounts, so not the roles page either.
  assert.equal((await h.request('GET', '/api/admin/roles', { token: String(sam['accessToken']) })).status, 403)
})
