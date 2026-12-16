// Organizations, collections and shared items (decisions/0009, 0015).
//
// The server stores and serves sealed keys; it never holds one it can open.
//
//   member lifecycle   invited (by address digest) → accepted → confirmed
//                      Only a confirmed member is ever given the org key or a
//                      collection key, and confirming is an admin comparing the
//                      member's key fingerprint out of band (threat A11).
//   org roles          owner · admin · member
//   collection access  view · edit · manage, and a "hide passwords" policy —
//                      enforced here on what is served and accepted; the
//                      cryptography decides who *can* decrypt.
//
// An invitation is stored against the invitee's address digest, so inviting
// answers the same whether or not the address has an account (threat A7), and
// the invitation appears when that person signs in.

import { mapLimit } from '../limit.js'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'

import type { App } from '../context.js'
import { HttpError, type LambdaEvent, type LambdaResponse, badRequest, conflict, forbidden, json, notFound, parseJsonBody } from '../http.js'
import { emailDigest } from '../identity.js'
import {
  COLLECTION_PREFIX, ITEM_PREFIX, ORG_INVITE_PREFIX, ORG_MEMBER_PREFIX, ORG_META_SK, ORG_PENDING_PREFIX, PROFILE_SK, USER_ORG_PREFIX,
  ACCESS_PREFIX, GROUP_ACCESS_PREFIX, GROUP_PREFIX, ORG_EVENT_PREFIX, STALE_PREFIX, staleSk, REQUEST_PREFIX, requestSk, EMAIL_SK, SYSTEM_ORG_PREFIX, SYSTEM_PK, orgEventSk, systemOrgSk, accessPrefix, accessSk, collectionItemsPk, legacyCollectionItemsPk, groupAccessSk, groupSk, collectionSk, emailPk, isValidId, itemSk, orgInviteSk, orgMemberSk, orgPendingSk,
  orgPk, userOrgSk, userPk,
} from '../keys.js'
import { AlreadyExists, type Item } from '../store.js'
import { requireEmail, requireSealed, requireSharedKey } from '../validate.js'
import { audit, createInvite, getRegistry, getSettings, putRegistry } from '../system.js'
import { inviteMessage, notify } from '../mail.js'
import { requirePermission, roleOf } from '../roles.js'
import { addNote, addNotes } from '../inbox.js'
import { enforce, type Limit } from '../ratelimit.js'
import { streamAudit } from '../audit-stream.js'
import { hasSecondFactor } from '../twofactor.js'
import { requireUnchanged } from './vault.js'

/** 'guest' (decisions/0032, 2d): sees only the collections given to them, never
 *  the other members or groups, cannot ask for more, and may have an end date. */
export type OrgRole = 'owner' | 'admin' | 'member' | 'guest'
const isStaff = (role: OrgRole) => role === 'owner' || role === 'admin'
const MAX_GUEST_DAYS = 366
export type Permission = 'view' | 'edit' | 'manage'
const PERMISSIONS: readonly Permission[] = ['view', 'edit', 'manage']
const RANK: Record<Permission, number> = { view: 1, edit: 2, manage: 3 }
const MAX_LABEL = 80
const MAX_HINT = 80

interface Member extends Item {
  userId: string
  role: OrgRole
  /** A guest's access ends at this instant (ISO 8601), if set. */
  until?: string
  status: 'accepted' | 'confirmed'
  label: string
  /** The public key as it was when the member accepted. What an admin
   *  confirms, and what keys are sealed to; never updated silently. */
  publicKey: string
  orgKeyBlob?: string
  joinedAt: string
  confirmedAt?: string
  /** Groups chosen when they were invited (B2). Joined by the admin's app at
   *  confirmation, because group access needs keys sealed to them there. */
  pendingGroups?: string[]
  /** The signing key as it was when the member was (re)confirmed (0025). */
  signingPublicKey?: string
  /** For an admin: the owner's signature endorsing their keys to sign grants. */
  endorsement?: string
}

// ── Permission sets (decisions/0032, 2b) ─────────────────────────────────────
// A named bundle of what someone may do in a collection. The level is what the
// server enforces (reading, writing, managing access); revealing passwords,
// filling pages and exporting are kept by the apps, as hide-passwords is.
export interface PermissionSet { id: string; name: string; level: Permission; reveal: boolean; fill: boolean; export: boolean; builtin?: true }
export const BUILTIN_SETS: readonly PermissionSet[] = [
  { id: 'use-only', name: 'Use only', level: 'view', reveal: false, fill: true, export: false, builtin: true },
  { id: 'viewer', name: 'Viewer', level: 'view', reveal: true, fill: true, export: false, builtin: true },
  { id: 'editor', name: 'Editor', level: 'edit', reveal: true, fill: true, export: true, builtin: true },
  { id: 'manager', name: 'Manager', level: 'manage', reveal: true, fill: true, export: true, builtin: true },
]
const PSET_PREFIX = 'PSET#'
const psetSk = (id: string) => `${PSET_PREFIX}${id}`
const MAX_SETS = 50

async function customSets(app: App, orgId: string): Promise<PermissionSet[]> {
  return (await app.store.query(orgPk(orgId), PSET_PREFIX)).map((r) => ({ id: String(r['id']), name: String(r['name']), level: r['level'] as Permission, reveal: r['reveal'] === true, fill: r['fill'] === true, export: r['export'] === true }))
}
async function findSet(app: App, orgId: string, id: unknown): Promise<PermissionSet> {
  const set = BUILTIN_SETS.find((x) => x.id === id) ?? (typeof id === 'string' && isValidId(id) ? (await customSets(app, orgId)).find((x) => x.id === id) : undefined)
  if (!set) throw badRequest('set must be one of this organization\'s permission sets.')
  return set
}
/** What a grant allows: its set's rights, or for a grant made before sets,
 *  the built-in set its level and hide-passwords amount to. */
function rightsOf(a: { permission: Permission; hidePasswords: boolean; set?: string }, sets: readonly PermissionSet[]): { set: string; reveal: boolean; fill: boolean; export: boolean } {
  const s = a.set ? sets.find((x) => x.id === a.set) : undefined
  if (s) return { set: s.id, reveal: s.reveal, fill: s.fill, export: s.export }
  const builtin = a.permission === 'view' ? (a.hidePasswords ? 'use-only' : 'viewer') : a.permission === 'edit' ? 'editor' : 'manager'
  return { set: builtin, reveal: !a.hidePasswords, fill: true, export: a.permission !== 'view' }
}

interface Access extends Item {
  collectionId: string
  userId: string
  keyBlob: string
  keyVersion: number
  permission: Permission
  hidePasswords: boolean
  /** The permission set it was given with (2b); absent on older grants. */
  set?: string
  /** Granted because the member is in this group; removed with it. */
  viaGroup?: string
  /** A check-out (D7): access ends at this instant (ISO 8601). */
  until?: string
  /** The granting admin's signature over this grant (decisions/0025), and who. */
  signature?: string
  signedBy?: string
}

interface Group extends Item {
  id: string
  nameBlob: string
  members: string[]
}

interface GroupAccess extends Item {
  collectionId: string
  groupId: string
  permission: Permission
  hidePasswords: boolean
  /** The permission set the group was given (2b). */
  set?: string
}

interface Collection extends Item {
  id: string
  nameBlob: string
  keyVersion: number
  /** Set when someone lost access: the key should be rotated (step 4). */
  rotationNeeded?: boolean
  /** This version's key sealed to the organization recovery key (0026). */
  recoveryBlob?: string
  createdAt: string
}

const now = (app: App) => new Date(app.now()).toISOString()
/** A grant signature (0025): ECDSA P-256 in P1363 form, 64 bytes base64url. */
const optSignature = (v: unknown): string | undefined => {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(v)) throw badRequest('signature must be an ECDSA P-256 signature.')
  return v
}
const signed = (v: unknown, by: string) => { const sig = optSignature(v); return sig ? { signature: sig, signedBy: by } : {} }
const body = (event: LambdaEvent) => parseJsonBody<Record<string, unknown>>(event)
const label = (v: unknown, field = 'label') => {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string' || v.trim().length > MAX_LABEL) throw badRequest(`${field} is at most ${MAX_LABEL} characters.`)
  return v.trim()
}
const id = (v: unknown, field: string) => {
  if (!isValidId(v)) throw badRequest(`${field} must be an identifier.`)
  return v
}

async function member(app: App, orgId: string, userId: string): Promise<Member | null> {
  return (await app.store.get(orgPk(orgId), orgMemberSk(userId))) as Member | null
}

/** The caller as a member of the organization, or a 404 for anyone else —
 *  an organization you do not belong to is indistinguishable from none. */
const guestEnded = (app: App, m: { role: OrgRole; until?: string }) => m.role === 'guest' && !!m.until && Date.parse(m.until) <= app.now()

async function requireMember(app: App, orgId: string, userId: string, opts: { confirmed?: boolean; admin?: boolean; owner?: boolean } = {}): Promise<Member> {
  if (!isValidId(orgId)) throw notFound()
  const m = await member(app, orgId, userId)
  if (!m) throw notFound()
  // A company the operator suspended (hosted tenants, admin console phase 4).
  if ((await app.store.get(orgPk(orgId), ORG_META_SK))?.['suspended'] === true) {
    throw new HttpError(403, 'forbidden', 'This company is suspended by the people who run this server. Your own vault still works; ask them, or your company admin.')
  }
  // A guest whose time is up gets nothing more from the organization.
  if (guestEnded(app, m)) throw new HttpError(403, 'forbidden', 'Your guest access to this organization has ended.')
  if ((opts.confirmed || opts.admin || opts.owner) && m.status !== 'confirmed') throw forbidden()
  if (opts.admin && !isStaff(m.role)) throw forbidden()
  if (opts.owner && m.role !== 'owner') throw forbidden()
  return m
}

/** People who hold or are offered a seat: members and open invitations. */
export async function seatsUsed(app: App, orgId: string, exceptDigest?: string): Promise<number> {
  const rows = await app.store.query(orgPk(orgId))
  return rows.filter((r) => r.sk.startsWith(ORG_MEMBER_PREFIX) || (r.sk.startsWith(ORG_PENDING_PREFIX) && r['digest'] !== exceptDigest)).length
}

/** Refuses a new seat when the operator set a limit and it is reached. */
async function requireSeat(app: App, orgId: string, meta: Item | null, exceptDigest?: string): Promise<void> {
  const limit = meta?.['seatLimit']
  if (typeof limit !== 'number') return
  if ((await seatsUsed(app, orgId, exceptDigest)) >= limit) {
    throw conflict(`This company has used all ${limit} of its seats. Remove someone or withdraw an invitation, or ask the people who run this server for more.`)
  }
}

async function access(app: App, orgId: string, collectionId: string, userId: string): Promise<Access | null> {
  const a = (await app.store.get(orgPk(orgId), accessSk(collectionId, userId))) as Access | null
  // A check-out that has run out ends here, the first time anything looks:
  // the row goes, the collection is marked for a key rotation, and they are told.
  if (a?.until && Date.parse(a.until) <= app.now()) {
    await app.store.delete(a.pk, a.sk)
    const c = await app.store.get(orgPk(orgId), collectionSk(collectionId))
    if (c) await app.store.put({ ...c, rotationNeeded: true })
    await orgEvent(app, orgId, 'system', 'access.expire', { collectionId, target: userId })
    await addNote(app, userId, 'access-ended', { orgId, collectionId })
    return null
  }
  return a
}

/** The owner and admins who can act on a request or a sensitive-item alert. */
async function managers(app: App, orgId: string, except?: string): Promise<string[]> {
  return ((await app.store.query(orgPk(orgId), ORG_MEMBER_PREFIX)) as Member[])
    .filter((m) => m.status === 'confirmed' && isStaff(m.role) && m.userId !== except).map((m) => m.userId)
}

export interface Policies { requireTwoFactor: boolean; minPasswordScore: number; maxIdleMinutes: number | null }
const DEFAULT_POLICIES: Policies = { requireTwoFactor: false, minPasswordScore: 0, maxIdleMinutes: null }

async function policiesOf(app: App, orgId: string): Promise<Policies> {
  const meta = await app.store.get(orgPk(orgId), ORG_META_SK)
  return { ...DEFAULT_POLICIES, ...((meta?.['policies'] as Partial<Policies>) ?? {}) }
}

/** What stops this account meeting the organization's policies, if anything. */
async function policyGap(app: App, orgId: string, userId: string): Promise<string | null> {
  const p = await policiesOf(app, orgId)
  if (!p.requireTwoFactor && !p.minPasswordScore) return null
  const profile = await app.store.get(userPk(userId), PROFILE_SK)
  if (p.requireTwoFactor && !hasSecondFactor(profile)) return 'This organization requires two-factor sign-in. Turn it on in Settings.'
  if (p.minPasswordScore && Number(profile?.['passwordScore'] ?? 0) < p.minPasswordScore) return 'This organization requires a stronger master password. Change it in Settings.'
  return null
}

async function requireCompliant(app: App, orgId: string, userId: string): Promise<void> {
  const gap = await policyGap(app, orgId, userId)
  if (gap) throw new HttpError(403, 'policy_required', gap)
}

async function requireAccess(app: App, orgId: string, collectionId: string, userId: string, at: Permission): Promise<{ m: Member; a: Access; c: Collection }> {
  const m = await requireMember(app, orgId, userId, { confirmed: true })
  await requireCompliant(app, orgId, userId)
  if (!isValidId(collectionId)) throw notFound()
  const c = (await app.store.get(orgPk(orgId), collectionSk(collectionId))) as Collection | null
  if (!c) throw notFound()
  const a = await access(app, orgId, collectionId, userId)
  if (!a) throw notFound()
  if (RANK[a.permission] < RANK[at]) throw forbidden()
  return { m, a, c }
}

async function publicKeyOf(app: App, userId: string): Promise<string> {
  const profile = await app.store.get(userPk(userId), PROFILE_SK)
  const pk = profile?.['publicKey']
  if (typeof pk !== 'string') throw new HttpError(409, 'conflict', 'This account has no identity key yet; it is created on the next unlock.')
  return pk
}

/** Before an account is deleted: leave every organization it belongs to
 *  (re-key flags as for a removal), or report the ones it owns, which must be
 *  deleted or handed over first. */
export async function leaveAllOrgs(app: App, userId: string, dryRun: boolean): Promise<{ owned: string[] }> {
  const owned: string[] = []
  for (const p of await app.store.query(userPk(userId), USER_ORG_PREFIX)) {
    const orgId = String(p['orgId'])
    const m = await member(app, orgId, userId)
    if (!m) { if (!dryRun) await app.store.delete(p.pk, p.sk); continue }
    if (m.role === 'owner') { owned.push(String((await app.store.get(orgPk(orgId), ORG_META_SK))?.['hint'] ?? orgId)); continue }
    if (dryRun) continue
    await detachMember(app, orgId, m, 'system', 'member.remove')
  }
  return { owned }
}

// ── Data migration: organization-scoped item partitions ──────────────────

const ITEMS_MIGRATION = 'DATAMIG#collection-items-by-org'

/** Moves items from the old COLLI#<collection> partitions to
 *  COLLI#<org>#<collection>, once. If two organizations used the same
 *  collection id, the items belong to the collection created first — a later
 *  one with the same id could only have been made to reach them. */
export async function migrateItemPartitions(app: App): Promise<number> {
  if (await app.store.get(SYSTEM_PK, ITEMS_MIGRATION)) return 0
  const owners = new Map<string, { orgId: string; createdAt: string }>()
  for (const ix of await app.store.query(SYSTEM_PK, SYSTEM_ORG_PREFIX)) {
    const orgId = String(ix['orgId'])
    for (const c of await app.store.query(orgPk(orgId), COLLECTION_PREFIX) as Collection[]) {
      const prev = owners.get(c.id)
      if (!prev || c.createdAt < prev.createdAt) owners.set(c.id, { orgId, createdAt: c.createdAt })
    }
  }
  let moved = 0
  for (const [collectionId, { orgId }] of owners) {
    for (const row of await app.store.query(legacyCollectionItemsPk(collectionId), ITEM_PREFIX)) {
      await app.store.put({ ...row, pk: collectionItemsPk(orgId, collectionId) })
      await app.store.delete(row.pk, row.sk)
      moved++
    }
  }
  await app.store.put({ pk: SYSTEM_PK, sk: ITEMS_MIGRATION, at: new Date(app.now()).toISOString(), moved })
  return moved
}

// ── Access audit ──────────────────────────────────────────────────────────
// Events on ciphertext the server cannot read: who did what to which item
// id, in which collection. Writes, grants and membership changes are recorded
// here as they happen; opening, revealing and copying happen only in a
// member's app, which reports them (and a modified app could stay silent —
// the log says so). Kept as long as the server policy's audit retention.

/** What a member's app reports. 'fill' comes from the browser extension (decisions/0029). */
export const CLIENT_EVENTS = ['view', 'reveal', 'copy', 'fill'] as const

export async function orgEvent(app: App, orgId: string, actor: string, action: string, extra: { collectionId?: string; itemId?: string; target?: string; groupId?: string; reported?: boolean } = {}): Promise<void> {
  const at = new Date(app.now()).toISOString()
  await app.store.put({
    pk: orgPk(orgId), sk: orgEventSk(at, randomUUID().slice(0, 8)), at, actor, action, ...extra,
    expiresAt: Math.floor(app.now() / 1000) + (await getSettings(app)).policy.auditDays * 86_400,
  })
  streamAudit(app, { source: 'organization', at, actor, action, orgId, ...(extra.collectionId ? { collectionId: extra.collectionId } : {}), ...(extra.itemId ? { itemId: extra.itemId } : {}), ...(extra.target ? { target: extra.target } : {}), ...(extra.groupId ? { groupId: extra.groupId } : {}) })
}

/** A member's app reports opening, revealing or copying a shared item. */
export async function reportEvent(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  const b = body(event)
  const action = b['action']
  if (!(CLIENT_EVENTS as readonly unknown[]).includes(action)) throw badRequest('action must be view, reveal, copy or fill.')
  const collectionId = String(b['collectionId'] ?? '')
  const itemId = id(b['itemId'], 'itemId')
  const { m } = await requireAccess(app, orgId, collectionId, userId, 'view')
  await orgEvent(app, orgId, userId, `item.${action as string}`, { collectionId, itemId, reported: true })
  const row = await app.store.get(collectionItemsPk(orgId, collectionId), itemSk(itemId))
  if (row?.['sensitive']) await addNotes(app, await managers(app, orgId, userId), 'sensitive-opened', { orgId, collectionId, itemId, who: m.label, action: action as string })
  return json(201, { ok: true })
}

export async function events(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const rows = await app.store.query(orgPk(orgId), ORG_EVENT_PREFIX)
  rows.sort((a, b) => String(b['at']).localeCompare(String(a['at'])))
  return json(200, { events: rows.slice(0, 500).map((r) => ({
    at: r['at'], actor: r['actor'], action: r['action'], collectionId: r['collectionId'] ?? null, itemId: r['itemId'] ?? null, target: r['target'] ?? null, groupId: r['groupId'] ?? null, reported: !!r['reported'],
  })) })
}

// ── Organizations ─────────────────────────────────────────────────────────

export async function createOrg(app: App, userId: string, event: LambdaEvent): Promise<LambdaResponse> {
  const b = body(event)
  const orgId = id(b['id'], 'id')
  const nameBlob = requireSealed(b['nameBlob'], 'nameBlob', 4096)
  const orgKeyBlob = requireSharedKey(b['orgKeyBlob'], 'orgKeyBlob')
  const hint = label(b['hint'], 'hint').slice(0, MAX_HINT)
  // 'direct' (D11): a private space between two people, made by "Share with a
  // person". The same keys, confirmation and audit as any organization; only
  // the size is fixed and the app presents it as a person, not a team.
  const kind = b['kind'] === 'direct' ? 'direct' : 'team'
  // On a hosted server, companies are invited by its operator (decisions/0033):
  // its owner and admins may create one, or someone holding a company
  // invitation, once. Direct shares between two people are always allowed.
  let usedGrant = false
  if (kind === 'team' && app.config.hostedTenants) {
    const role = await roleOf(app, userId)
    if (role !== 'owner' && role !== 'admin') {
      if ((await getRegistry(app, userId))?.companyGrant !== true) throw new HttpError(403, 'forbidden', 'Companies on this server are invited by its operator. You can still share an item with one person.')
      usedGrant = true
    }
  }
  // A business Vault is one company (decisions/0032). Direct shares between
  // two people are still allowed.
  if (kind === 'team' && app.config.edition === 'business') {
    for (const ix of await app.store.query(SYSTEM_PK, SYSTEM_ORG_PREFIX)) {
      const other = await app.store.get(orgPk(String(ix['orgId'])), ORG_META_SK)
      if (other && other['kind'] !== 'direct') throw conflict('This business Vault has one company. Ask its owner or an admin to invite you.')
    }
  }
  const publicKey = await publicKeyOf(app, userId)
  const at = now(app)
  try {
    await app.store.put({ pk: orgPk(orgId), sk: ORG_META_SK, id: orgId, nameBlob, hint, kind, createdAt: at, createdBy: userId }, { mustNotExist: true })
  } catch (err) {
    if (err instanceof AlreadyExists) throw conflict('An organization with that id exists.')
    throw err
  }
  const ownerSigning = await signingKeyOf(app, userId)
  const owner: Member = { pk: orgPk(orgId), sk: orgMemberSk(userId), userId, role: 'owner', status: 'confirmed', label: label(b['label']) || 'Owner', publicKey, orgKeyBlob, joinedAt: at, confirmedAt: at, ...(ownerSigning ? { signingPublicKey: ownerSigning } : {}) }
  await app.store.put(owner)
  await app.store.put({ pk: userPk(userId), sk: userOrgSk(orgId), orgId })
  await app.store.put({ pk: SYSTEM_PK, sk: systemOrgSk(orgId), orgId, createdAt: at, createdBy: userId })
  // A company invitation creates one company.
  if (usedGrant) {
    const reg = await getRegistry(app, userId)
    if (reg) { const { companyGrant: _g, ...rest } = reg; await putRegistry(app, rest) }
  }
  return json(201, { id: orgId })
}

export async function myOrgs(app: App, userId: string): Promise<LambdaResponse> {
  const pointers = await app.store.query(userPk(userId), USER_ORG_PREFIX)
  const orgs = []
  for (const p of pointers) {
    const orgId = String(p['orgId'])
    const [meta, m] = await Promise.all([app.store.get(orgPk(orgId), ORG_META_SK), member(app, orgId, userId)])
    if (!meta || !m) continue
    const policies = { ...DEFAULT_POLICIES, ...((meta['policies'] as Partial<Policies>) ?? {}) }
    orgs.push({
      id: orgId, nameBlob: meta['nameBlob'], hint: meta['hint'] ?? '', kind: meta['kind'] === 'direct' ? 'direct' : 'team', role: m.role, status: m.status, policies,
      ...(meta['suspended'] === true ? { suspended: true } : {}),
      recovery: meta['recovery'] ? { createdAt: (meta['recovery'] as Record<string, unknown>)['createdAt'], publicKey: (meta['recovery'] as Record<string, unknown>)['publicKey'] } : null,
      policyGap: m.status === 'confirmed' ? await policyGap(app, orgId, userId) : null,
      // A guest whose time is up sees the organization, and that it ended (2d).
      ...(m.until ? { until: m.until } : {}),
      ...(guestEnded(app, m) ? { ended: true } : m.orgKeyBlob ? { orgKeyBlob: m.orgKeyBlob } : {}),
    })
  }
  return json(200, { orgs })
}

export async function deleteOrg(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { owner: true })
  await purgeOrg(app, orgId)
  return json(200, { ok: true })
}

/** Removes an organization and everything in it. */
export async function purgeOrg(app: App, orgId: string): Promise<void> {
  for (const c of await app.store.query(orgPk(orgId), COLLECTION_PREFIX)) {
    for (const i of await app.store.query(collectionItemsPk(orgId, String(c['id'])))) await app.store.delete(i.pk, i.sk)
  }
  for (const row of await app.store.query(orgPk(orgId))) {
    if (row.sk.startsWith(ORG_MEMBER_PREFIX)) await app.store.delete(userPk(String(row['userId'])), userOrgSk(orgId))
    if (row.sk.startsWith(ORG_PENDING_PREFIX)) await app.store.delete(emailPk(row.sk.slice(ORG_PENDING_PREFIX.length)), orgInviteSk(orgId))
    // Its verified domains go with it: left behind, they would keep approving
    // sign-ups, and no other company could claim them.
    if (row.sk === ORG_META_SK && Array.isArray(row['domains'])) {
      for (const d of row['domains'] as { domain: string }[]) {
        const owner = await app.store.get(SYSTEM_PK, `DOMAIN#${d.domain}`)
        if (owner?.['orgId'] === orgId) await app.store.delete(owner.pk, owner.sk)
      }
    }
    await app.store.delete(row.pk, row.sk)
  }
  await app.store.delete(SYSTEM_PK, systemOrgSk(orgId))
}

/** How many items all shared collections hold, for the operator's overview. */
export async function countSharedItems(app: App): Promise<number> {
  let n = 0
  for (const ix of await app.store.query(SYSTEM_PK, SYSTEM_ORG_PREFIX)) {
    const orgId = String(ix['orgId'])
    for (const c of await app.store.query(orgPk(orgId), COLLECTION_PREFIX) as Collection[]) {
      n += (await app.store.query(collectionItemsPk(orgId, c.id), ITEM_PREFIX)).length
    }
  }
  return n
}

/** For the server operator: every organization, by counts and the display
 *  name its creator typed — never its contents, which they cannot open. */
export async function adminList(app: App): Promise<LambdaResponse> {
  const index = await app.store.query(SYSTEM_PK, SYSTEM_ORG_PREFIX)
  const out = []
  for (const ix of index) {
    const orgId = String(ix['orgId'])
    const rows = await app.store.query(orgPk(orgId))
    const meta = rows.find((r) => r.sk === ORG_META_SK)
    if (!meta) continue
    const members = rows.filter((r) => r.sk.startsWith(ORG_MEMBER_PREFIX)) as Member[]
    const colls = rows.filter((r) => r.sk.startsWith(COLLECTION_PREFIX)) as Collection[]
    let items = 0
    for (const c of colls) items += (await app.store.query(collectionItemsPk(orgId, c.id), ITEM_PREFIX)).length
    out.push({
      id: orgId, hint: meta['hint'] ?? '', kind: meta['kind'] === 'direct' ? 'direct' : 'team', createdAt: meta['createdAt'], ownerId: members.find((m) => m.role === 'owner')?.userId ?? null,
      members: members.filter((m) => m.status === 'confirmed').length, awaiting: members.filter((m) => m.status !== 'confirmed').length,
      pending: rows.filter((r) => r.sk.startsWith(ORG_PENDING_PREFIX)).length, collections: colls.length, items,
      rotationDue: colls.filter((c) => c.rotationNeeded).length,
      policies: { ...DEFAULT_POLICIES, ...((meta['policies'] as Partial<Policies>) ?? {}) },
      seatLimit: typeof meta['seatLimit'] === 'number' ? meta['seatLimit'] : null,
      suspended: meta['suspended'] === true,
      domains: Array.isArray(meta['domains']) ? (meta['domains'] as { domain: string; token: string; verifiedAt?: string }[]) : [],
    })
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return json(200, { orgs: out })
}

export async function setPolicies(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const b = body(event)
  const score = Number(b['minPasswordScore'] ?? 0)
  const idle = b['maxIdleMinutes'] === null || b['maxIdleMinutes'] === undefined ? null : Number(b['maxIdleMinutes'])
  if (!Number.isInteger(score) || score < 0 || score > 4) throw badRequest('minPasswordScore must be 0 to 4.')
  if (idle !== null && (!Number.isInteger(idle) || idle < 1 || idle > 15)) throw badRequest('maxIdleMinutes must be 1 to 15, or null.')
  const policies: Policies = { requireTwoFactor: b['requireTwoFactor'] === true, minPasswordScore: score, maxIdleMinutes: idle }
  const meta = await app.store.get(orgPk(orgId), ORG_META_SK)
  if (!meta) throw notFound()
  await app.store.put({ ...meta, policies })
  await orgEvent(app, orgId, userId, 'policies.change')
  return json(200, { policies })
}

/** For admins: which members do not meet the policies (never why in detail
 *  beyond the policy name). */
export async function compliance(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const ms = (await app.store.query(orgPk(orgId), ORG_MEMBER_PREFIX)) as Member[]
  const out = []
  for (const m of ms) out.push({ userId: m.userId, gap: m.status === 'confirmed' ? await policyGap(app, orgId, m.userId) : null })
  return json(200, { members: out })
}

// ── Invitations and membership ────────────────────────────────────────────

export async function invite(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  const me = await requireMember(app, orgId, userId, { admin: true })
  const b = body(event)
  // "Add to company" (decisions/0032): an existing account, by its id, for an
  // admin who already sees the server's account list. Otherwise an address.
  let email = ''
  let digest: string
  let fallbackLabel: string
  if (typeof b['userId'] === 'string') {
    await requirePermission(app, userId, 'users.read')
    if (!isValidId(b['userId'])) throw notFound()
    const reg = await getRegistry(app, b['userId'])
    if (!reg) throw notFound()
    digest = reg.emailDigest
    fallbackLabel = reg.label || 'Member'
  } else {
    email = requireEmail(b['email'])
    digest = emailDigest(email, app.config.pepper)
    fallbackLabel = email.split('@')[0]!
  }
  const role: OrgRole = b['role'] === 'admin' ? 'admin' : b['role'] === 'guest' ? 'guest' : 'member'
  if (role === 'admin' && me.role !== 'owner') throw forbidden()
  // Someone already here: an admin sees the member list, so this tells them
  // nothing about accounts outside it.
  const holder = (await app.store.get(emailPk(digest), EMAIL_SK))?.['userId']
  const already = typeof holder === 'string' ? await member(app, orgId, holder) : null
  if (already) throw conflict(`${already.label} is already in this organization${already.status === 'accepted' ? ', waiting to be confirmed' : ''}.`)
  // A guest may be given an end date, up to a year ahead.
  let until: string | undefined
  if (role === 'guest' && b['until'] !== undefined && b['until'] !== null && b['until'] !== '') {
    const t = Date.parse(String(b['until']))
    if (!Number.isFinite(t) || t <= app.now() || t > app.now() + MAX_GUEST_DAYS * 86_400_000) throw badRequest(`until must be a date within ${MAX_GUEST_DAYS} days from now.`)
    until = new Date(t).toISOString()
  }
  const memberLabel = label(b['label']) || fallbackLabel
  const meta0 = await app.store.get(orgPk(orgId), ORG_META_SK)
  if (meta0?.['kind'] === 'direct') {
    const rows = await app.store.query(orgPk(orgId))
    const people = rows.filter((r) => r.sk.startsWith(ORG_MEMBER_PREFIX) || (r.sk.startsWith(ORG_PENDING_PREFIX) && r['digest'] !== digest)).length
    if (people >= 2) throw conflict('A direct share is between two people. Share with someone else separately.')
  }
  // Groups to join once confirmed (B2): ids of this organization's groups.
  const raw = Array.isArray(b['groups']) ? b['groups'] : []
  if (raw.length > 20) throw badRequest('groups holds at most 20 ids.')
  const known = new Set(((await app.store.query(orgPk(orgId), GROUP_PREFIX)) as Group[]).map((g) => g.id))
  const groups = [...new Set(raw.map((g) => String(g)))]
  if (groups.some((g) => !known.has(g))) throw badRequest('groups must be groups of this organization.')
  const meta = await app.store.get(orgPk(orgId), ORG_META_SK)
  // Inviting again (a new role or label) keeps the seat it already has.
  await requireSeat(app, orgId, meta, digest)
  const at = now(app)
  // Both rows are written whether or not the address has an account: the
  // response is the same, and the invitation waits for them to sign in.
  await app.store.put({ pk: orgPk(orgId), sk: orgPendingSk(digest), digest, role, label: memberLabel, invitedBy: userId, invitedAt: at, ...(groups.length ? { groups } : {}), ...(until ? { until } : {}) })
  await app.store.put({ pk: emailPk(digest), sk: orgInviteSk(orgId), orgId, role, label: memberLabel, hint: meta?.['hint'] ?? '', invitedAt: at, ...(until ? { until } : {}) })
  await orgEvent(app, orgId, userId, 'member.invite', { target: memberLabel })
  // If they already have an account, it shows in their notifications too.
  const pointer = await app.store.get(emailPk(digest), EMAIL_SK)
  if (pointer?.['userId']) await addNote(app, String(pointer['userId']), 'org-invite', { orgId, hint: String(meta?.['hint'] ?? '') })
  // One invitation (decisions/0032): in a business Vault, an address with no
  // account also gets a sign-up code. Only there: elsewhere it would tell an
  // organization's admin whether an address has an account on the server.
  // On a hosted server a tenant's admin always gets a code, whether or not
  // the address has an account, so it reveals nothing about other tenants (0033).
  const hostedSignup = app.config.hostedTenants && meta?.['kind'] !== 'direct'
  if (b['withSignup'] === true && email && ((!pointer && app.config.edition === 'business') || hostedSignup)) {
    await audit(app, userId, 'invite.create', undefined, memberLabel)
    const { code, invite: signup } = await createInvite(app, userId, memberLabel, 7, 'user')
    const emailed = app.mailer ? await notify(app, { to: email, ...inviteMessage(app.config.origin, code, memberLabel, signup.expiresAt) }) : false
    const { registration } = await getSettings(app)
    return json(201, {
      ok: true, signup: { code, emailed, expiresAt: signup.expiresAt },
      ...(registration === 'closed' && !app.allowRegistration ? { warning: 'Registration is closed, so the sign-up code will not work until you set it to Invite only (Server → Overview → Registration).' } : {}),
    })
  }
  return json(201, { ok: true })
}

export async function withdrawInvite(app: App, userId: string, orgId: string, digest: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(digest)) throw notFound()
  const row = await app.store.get(orgPk(orgId), orgPendingSk(digest))
  if (!row) throw notFound()
  await app.store.delete(orgPk(orgId), orgPendingSk(digest))
  await app.store.delete(emailPk(digest), orgInviteSk(orgId))
  await orgEvent(app, orgId, userId, 'member.withdraw', { target: String(row['label'] ?? '') })
  return json(200, { ok: true })
}

async function digestOf(app: App, userId: string): Promise<string> {
  const profile = await app.store.get(userPk(userId), PROFILE_SK)
  if (!profile) throw notFound()
  return String(profile['emailDigest'])
}

export async function myInvitations(app: App, userId: string): Promise<LambdaResponse> {
  const rows = await app.store.query(emailPk(await digestOf(app, userId)), ORG_INVITE_PREFIX)
  return json(200, { invitations: rows.map((r) => ({ orgId: r['orgId'], hint: r['hint'] ?? '', role: r['role'], invitedAt: r['invitedAt'] })) })
}

export async function acceptInvite(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  if (!isValidId(orgId)) throw notFound()
  const digest = await digestOf(app, userId)
  const inv = await app.store.get(emailPk(digest), orgInviteSk(orgId))
  if (!inv) throw notFound()
  if ((await app.store.get(orgPk(orgId), ORG_META_SK))?.['suspended'] === true) throw new HttpError(403, 'forbidden', 'This company is suspended by the people who run this server, so it takes no one new for now.')
  const publicKey = await publicKeyOf(app, userId)
  const pendingRow = await app.store.get(orgPk(orgId), orgPendingSk(digest))
  const pendingGroups = Array.isArray(pendingRow?.['groups']) ? (pendingRow!['groups'] as string[]) : []
  const role: OrgRole = inv['role'] === 'admin' ? 'admin' : inv['role'] === 'guest' ? 'guest' : 'member'
  const m: Member = { pk: orgPk(orgId), sk: orgMemberSk(userId), userId, role, ...(role === 'guest' && typeof inv['until'] === 'string' ? { until: inv['until'] } : {}), status: 'accepted', label: String(inv['label'] ?? 'Member'), publicKey, joinedAt: now(app), ...(pendingGroups.length ? { pendingGroups } : {}) }
  try {
    await app.store.put(m, { mustNotExist: true })
  } catch (err) {
    if (!(err instanceof AlreadyExists)) throw err
  }
  await app.store.put({ pk: userPk(userId), sk: userOrgSk(orgId), orgId })
  await app.store.delete(emailPk(digest), orgInviteSk(orgId))
  await app.store.delete(orgPk(orgId), orgPendingSk(digest))
  await addNotes(app, await managers(app, orgId, userId), 'member-accepted', { orgId, who: m.label })
  return json(200, { ok: true, status: 'accepted' })
}

export async function declineInvite(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  if (!isValidId(orgId)) throw notFound()
  const digest = await digestOf(app, userId)
  await app.store.delete(emailPk(digest), orgInviteSk(orgId))
  await app.store.delete(orgPk(orgId), orgPendingSk(digest))
  return json(200, { ok: true })
}

/** Members and pending invitations. Public keys are included so an admin's
 *  client can show fingerprints and seal keys to confirmed members. */
export async function members(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  const me = await requireMember(app, orgId, userId, { confirmed: true })
  const rows = await app.store.query(orgPk(orgId))
  // A guest sees only the owner and admins, and themselves (2d).
  const memberRows = (rows.filter((r) => r.sk.startsWith(ORG_MEMBER_PREFIX)) as Member[])
    .filter((m) => me.role !== 'guest' || isStaff(m.role) || m.userId === userId)
  const current = new Map(await mapLimit(memberRows, async (m) => [m.userId, await signingKeyOf(app, m.userId)] as const))
  const grants = isStaff(me.role) ? rows.filter((r) => r.sk.startsWith(ACCESS_PREFIX)) as Access[] : []
  const list = memberRows.map((m) => ({
    userId: m.userId, role: m.role, status: m.status, label: m.label, publicKey: m.publicKey, joinedAt: m.joinedAt, confirmedAt: m.confirmedAt ?? null,
    signingPublicKey: m.signingPublicKey ?? null, currentSigningKey: current.get(m.userId) ?? null, endorsement: m.endorsement ?? null,
    pendingGroups: !isStaff(me.role) ? [] : (m.pendingGroups ?? []),
    // Collections nobody else could manage if this person went.
    ...(isStaff(me.role) ? { onlyManagerOf: onlyManagerOf(grants, m.userId) } : {}),
    ...(m.until ? { until: m.until, ...(guestEnded(app, m) ? { ended: true } : {}) } : {}),
  }))
  const pending = !isStaff(me.role) ? [] : rows.filter((r) => r.sk.startsWith(ORG_PENDING_PREFIX))
    .map((r) => ({ id: r['digest'], label: r['label'], role: r['role'], invitedAt: r['invitedAt'], groups: r['groups'] ?? [], ...(r['until'] ? { until: r['until'] } : {}) }))
  return json(200, { members: list, pending })
}

/** An admin confirms a member after comparing fingerprints, by sending the
 *  org key sealed to the public key that member accepted with. */
export async function confirmMember(app: App, userId: string, event: LambdaEvent, orgId: string, target: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const m = await member(app, orgId, target)
  if (!m) throw notFound()
  if (m.status === 'confirmed') throw conflict('Already confirmed.')
  const orgKeyBlob = requireSharedKey(body(event)['orgKeyBlob'], 'orgKeyBlob')
  // If the account's key changed since it accepted, the admin confirmed a
  // fingerprint that is no longer current. Refuse rather than seal to it.
  if ((await publicKeyOf(app, target)) !== m.publicKey) throw conflict('This member\'s identity key changed after they accepted. Remove them and invite again.')
  const signingPublicKey = await signingKeyOf(app, target)
  await app.store.put({ ...m, status: 'confirmed', orgKeyBlob, confirmedAt: now(app), ...(signingPublicKey ? { signingPublicKey } : {}) })
  await orgEvent(app, orgId, userId, 'member.confirm', { target })
  return json(200, { ok: true })
}

export async function setMemberRole(app: App, userId: string, event: LambdaEvent, orgId: string, target: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { owner: true })
  const role = body(event)['role']
  if (role !== 'admin' && role !== 'member') throw badRequest('role must be admin or member.')
  const m = await member(app, orgId, target)
  if (!m) throw notFound()
  if (m.role === 'owner') throw forbidden()
  if (m.status !== 'confirmed') throw conflict('Confirm them first, by fingerprint; then change their role.')
  const endorsement = role === 'admin' ? optSignature(body(event)['endorsement']) : undefined
  // A guest who becomes a member has no end date any more.
  const { endorsement: _e, until: _u, ...rest } = m
  await app.store.put({ ...rest, role, ...(endorsement ? { endorsement } : {}) })
  if (role !== m.role) await orgEvent(app, orgId, userId, role === 'admin' ? 'member.make-admin' : 'member.make-member', { target })
  return json(200, { ok: true })
}

/** Removes a member (or lets one leave). Every collection they could read is
 *  marked for key rotation: they may have kept its key. */
export async function removeMember(app: App, userId: string, orgId: string, target: string): Promise<LambdaResponse> {
  const self = target === userId
  // Leaving is always allowed: also for a guest whose time is up, or while the
  // company is suspended.
  const own = self && isValidId(orgId) ? await member(app, orgId, userId) : null
  if (self && !own) throw notFound()
  const me = own ?? await requireMember(app, orgId, userId)
  if (!self && (me.status !== 'confirmed' || !isStaff(me.role))) throw forbidden()
  const m = await member(app, orgId, target)
  if (!m) throw notFound()
  if (m.role === 'owner') throw new HttpError(409, 'conflict', 'The owner cannot be removed. Delete the organization instead.')
  if (m.role === 'admin' && me.role !== 'owner' && !self) throw forbidden()
  // Someone leaving hands over first. Removing someone else is never held up:
  // it may be urgent, and the admin is told which collections it concerns.
  if (self) {
    const left = onlyManagerOf(await accessRows(app, orgId), target)
    if (left.length) throw conflict(`You are the only one who can manage ${left.length === 1 ? 'a collection' : `${left.length} collections`} here. Give someone else the Manager permission first, or delete ${left.length === 1 ? 'it' : 'them'}.`)
  }
  const { rotate, stale } = await detachMember(app, orgId, m, userId, self ? 'member.leave' : 'member.remove')
  return json(200, { ok: true, rotationNeeded: rotate, passwordsToChange: stale })
}

/** Takes a member out of an organization (B9): their access goes, every
 *  collection they could open is marked for a key rotation, and every item in
 *  those collections is listed as having a password they could have seen —
 *  until someone changes it. Their key copy only opens what existed before
 *  rotation; the passwords themselves are still in their memory or notes. */
async function detachMember(app: App, orgId: string, m: Member, actor: string, action: string): Promise<{ rotate: string[]; stale: number }> {
  const target = m.userId
  const rotate: string[] = []
  let stale = 0
  const since = now(app)
  for (const c of await app.store.query(orgPk(orgId), COLLECTION_PREFIX) as Collection[]) {
    const a = await access(app, orgId, c.id, target)
    if (!a) continue
    await app.store.delete(a.pk, a.sk)
    await app.store.put({ ...c, rotationNeeded: true })
    rotate.push(c.id)
    for (const it of await app.store.query(collectionItemsPk(orgId, c.id), ITEM_PREFIX)) {
      await app.store.put({ pk: orgPk(orgId), sk: staleSk(c.id, String(it['id'])), collectionId: c.id, itemId: it['id'], since, who: m.label })
      stale++
    }
  }
  for (const g of (await app.store.query(orgPk(orgId), GROUP_PREFIX)) as Group[]) {
    if (g.members.includes(target)) await app.store.put({ ...g, members: g.members.filter((x) => x !== target) })
  }
  // What they asked for goes with them: nobody could approve it any more.
  for (const r of await app.store.query(orgPk(orgId), REQUEST_PREFIX)) if (r['userId'] === target) await app.store.delete(r.pk, r.sk)
  await app.store.delete(orgPk(orgId), orgMemberSk(target))
  await app.store.delete(userPk(target), userOrgSk(orgId))
  await orgEvent(app, orgId, actor, action, { target })
  return { rotate, stale }
}

/** Items whose password someone who left could have seen, limited to the
 *  collections the caller can open. */
export async function staleItems(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { confirmed: true })
  const rows = await app.store.query(orgPk(orgId), STALE_PREFIX)
  const mine = new Set<string>()
  for (const cid of new Set(rows.map((r) => String(r['collectionId'])))) if (await access(app, orgId, cid, userId)) mine.add(cid)
  return json(200, { items: rows.filter((r) => mine.has(String(r['collectionId']))).map((r) => ({ collectionId: r['collectionId'], itemId: r['itemId'], since: r['since'], who: r['who'] })) })
}

// ── Collections ───────────────────────────────────────────────────────────

export async function collections(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  const me = await requireMember(app, orgId, userId, { confirmed: true })
  await requireCompliant(app, orgId, userId)
  const all = await app.store.query(orgPk(orgId), COLLECTION_PREFIX) as Collection[]
  const sets = [...BUILTIN_SETS, ...(await customSets(app, orgId))]
  const out = []
  for (const c of all) {
    const a = await access(app, orgId, c.id, userId)
    // A guest sees only what they were given (2d).
    if (!a && me.role === 'guest') continue
    // Everyone confirmed sees every collection's name (they hold the org key
    // that seals it anyway), so a member can ask for one they lack (D7).
    const requested = !a && me.role === 'member' ? Boolean(await app.store.get(orgPk(orgId), requestSk(c.id, userId))) : false
    out.push({
      id: c.id, nameBlob: c.nameBlob, keyVersion: c.keyVersion, rotationNeeded: !!c.rotationNeeded, recoveryCovered: Boolean(c.recoveryBlob),
      access: a ? { keyBlob: a.keyBlob, keyVersion: a.keyVersion, permission: a.permission, hidePasswords: a.hidePasswords, rights: rightsOf(a, sets), ...(a.until ? { until: a.until } : {}), ...(a.signature ? { signature: a.signature, signedBy: a.signedBy } : {}) } : null,
      ...(requested ? { requested } : {}),
    })
  }
  return json(200, { collections: out })
}

export async function createCollection(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const b = body(event)
  const collectionId = id(b['id'], 'id')
  const nameBlob = requireSealed(b['nameBlob'], 'nameBlob', 4096)
  const keyBlob = requireSharedKey(b['keyBlob'], 'keyBlob')
  const recoveryBlob = b['recoveryBlob'] === undefined ? undefined : requireSharedKey(b['recoveryBlob'], 'recoveryBlob')
  const c: Collection = { pk: orgPk(orgId), sk: collectionSk(collectionId), id: collectionId, nameBlob, keyVersion: 1, createdAt: now(app), ...(recoveryBlob ? { recoveryBlob } : {}) }
  try {
    await app.store.put(c, { mustNotExist: true })
  } catch (err) {
    if (err instanceof AlreadyExists) throw conflict('A collection with that id exists.')
    throw err
  }
  const a: Access = { pk: orgPk(orgId), sk: accessSk(collectionId, userId), collectionId, userId, keyBlob, keyVersion: 1, permission: 'manage', hidePasswords: false, ...signed(b['signature'], userId) }
  await app.store.put(a)
  await orgEvent(app, orgId, userId, 'collection.create', { collectionId })
  return json(201, { id: collectionId })
}

export async function renameCollection(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  await app.store.put({ ...c, nameBlob: requireSealed(body(event)['nameBlob'], 'nameBlob', 4096) })
  await orgEvent(app, orgId, userId, 'collection.rename', { collectionId })
  return json(200, { ok: true })
}

export async function deleteCollection(app: App, userId: string, orgId: string, collectionId: string): Promise<LambdaResponse> {
  const { m } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  if (!isStaff(m.role)) throw forbidden()
  for (const i of await app.store.query(collectionItemsPk(orgId, collectionId))) await app.store.delete(i.pk, i.sk)
  // Everything that names it: access, what groups were given, requests, and
  // the list of passwords to change.
  for (const prefix of [accessPrefix(collectionId), groupAccessSk(collectionId, ''), requestSk(collectionId, ''), staleSk(collectionId, '')]) {
    for (const r of await app.store.query(orgPk(orgId), prefix)) await app.store.delete(r.pk, r.sk)
  }
  await app.store.delete(orgPk(orgId), collectionSk(collectionId))
  await orgEvent(app, orgId, userId, 'collection.delete', { collectionId })
  return json(200, { ok: true })
}

export async function collectionAccess(app: App, userId: string, orgId: string, collectionId: string): Promise<LambdaResponse> {
  await requireAccess(app, orgId, collectionId, userId, 'manage')
  const grants = (await app.store.query(orgPk(orgId), accessPrefix(collectionId))) as Access[]
  // A signature counts while its signer runs the organization: members refuse
  // one by a former admin, so it is reported unsigned and signed again.
  const staff = new Set([...await managers(app, orgId)])
  const sets = [...BUILTIN_SETS, ...(await customSets(app, orgId))]
  return json(200, { access: grants.map((a) => ({ userId: a.userId, permission: a.permission, hidePasswords: a.hidePasswords, set: rightsOf(a, sets).set, keyVersion: a.keyVersion, viaGroup: a.viaGroup ?? null, ...(a.until ? { until: a.until } : {}), signed: Boolean(a.signature && a.signedBy && staff.has(a.signedBy)) })) })
}

/** Grants or changes a member's access. A new grant must carry the
 *  collection key sealed to that member — which only someone who can open
 *  the key can produce. */
export async function grantAccess(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string, target: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  const t = await member(app, orgId, target)
  if (!t || t.status !== 'confirmed') throw new HttpError(409, 'conflict', 'Only confirmed members can be given access.')
  const b = body(event)
  // A permission set (2b) decides the level and hide-passwords; without one,
  // the older permission and hidePasswords fields still work.
  const set = b['set'] !== undefined ? await findSet(app, orgId, b['set']) : null
  if (!set && !(PERMISSIONS as readonly unknown[]).includes(b['permission'])) throw badRequest('permission must be view, edit or manage.')
  const existing = await access(app, orgId, collectionId, target)
  // Sealed under a key that was replaced meanwhile: it would open nothing.
  if (b['keyVersion'] !== undefined && b['keyVersion'] !== c.keyVersion) throw conflict('The collection key changed; reload and try again.')
  const viaGroup = typeof b['viaGroup'] === 'string' && isValidId(b['viaGroup']) ? b['viaGroup'] : undefined
  // Joining a group never takes away what someone was given directly.
  if (viaGroup && existing && !existing.viaGroup) return json(200, { ok: true, kept: true })
  const permissionNow = set ? set.level : b['permission'] as Permission
  if (existing && !viaGroup && permissionNow !== 'manage') await requireAnotherManager(app, orgId, collectionId, (a) => a.userId === target)
  if (t.role === 'owner' && userId !== target && existing && !viaGroup && RANK[permissionNow] < RANK[existing.permission]) throw forbidden()
  const keyBlob = b['keyBlob'] === undefined && existing ? existing.keyBlob : requireSharedKey(b['keyBlob'], 'keyBlob')
  const a: Access = {
    pk: orgPk(orgId), sk: accessSk(collectionId, target), collectionId, userId: target, keyBlob,
    keyVersion: b['keyBlob'] === undefined && existing ? existing.keyVersion : c.keyVersion,
    permission: permissionNow, hidePasswords: set ? !set.reveal : b['hidePasswords'] === true,
    ...(set ? { set: set.id } : {}),
    ...(viaGroup ? { viaGroup } : existing?.viaGroup ? { viaGroup: existing.viaGroup } : {}),
    // A new key blob carries its own signature; a permission change keeps the old one.
    ...(b['keyBlob'] === undefined && existing?.signature && existing.signedBy ? { signature: existing.signature, signedBy: existing.signedBy } : signed(b['signature'], userId)),
  }
  // A check-out (D7): access for a few hours or days, then it ends by itself.
  if (b['hours'] !== undefined && b['hours'] !== null) {
    if (!(CHECKOUT_HOURS as readonly unknown[]).includes(b['hours'])) throw badRequest(`hours must be one of: ${CHECKOUT_HOURS.join(', ')}.`)
    a.until = new Date(app.now() + (b['hours'] as number) * 3_600_000).toISOString()
  } else if (b['hours'] === undefined && existing?.until) {
    // A changed permission or a new signature does not make a check-out
    // permanent; `hours: null` does.
    a.until = existing.until
  }
  await app.store.put(a)
  // What a group gives is written with the group, not with each person.
  if (a.viaGroup && await settleGroupAccess(app, orgId, collectionId, target)) throw conflict('That group no longer opens this collection; reload and try again.')
  await orgEvent(app, orgId, userId, existing ? 'access.change' : 'access.grant', { collectionId, target, ...(a.until ? { reported: false } : {}) })
  if (await app.store.get(orgPk(orgId), requestSk(collectionId, target))) {
    await app.store.delete(orgPk(orgId), requestSk(collectionId, target))
    await addNote(app, target, 'access-granted', { orgId, collectionId, until: a.until ?? null })
  }
  return json(200, { ok: true })
}

export const CHECKOUT_HOURS = [1, 8, 24, 72, 168] as const

/** A member asks for a collection they cannot open (D7). The owner and
 *  admins are told; one of them approves by granting access (for a while, or
 *  for good), or turns it down. */
export async function requestAccess(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string): Promise<LambdaResponse> {
  const me = await requireMember(app, orgId, userId, { confirmed: true })
  if (me.role === 'guest') throw new HttpError(403, 'forbidden', 'Guests are given collections by an admin; they cannot ask for others.')
  await requireCompliant(app, orgId, userId)
  if (!isValidId(collectionId) || !(await app.store.get(orgPk(orgId), collectionSk(collectionId)))) throw notFound()
  if (await access(app, orgId, collectionId, userId)) throw conflict('You can already open this collection.')
  const reason = String(body(event)['reason'] ?? '').trim().slice(0, 200)
  if (/[\u0000-\u001f<>]/.test(reason)) throw badRequest('reason must be plain text.')
  const at = now(app)
  await app.store.put({ pk: orgPk(orgId), sk: requestSk(collectionId, userId), collectionId, userId, label: me.label, reason, at })
  await orgEvent(app, orgId, userId, 'access.request', { collectionId })
  await addNotes(app, await managers(app, orgId, userId), 'access-request', { orgId, collectionId, who: me.label, reason })
  return json(201, { ok: true })
}

export async function listRequests(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const all = await app.store.query(orgPk(orgId))
  const has = new Set(all.map((r) => r.sk))
  // Left over from before removal cleaned up: nobody could approve them.
  const rows = all.filter((r) => r.sk.startsWith(REQUEST_PREFIX) && has.has(orgMemberSk(String(r['userId']))) && has.has(collectionSk(String(r['collectionId']))))
  return json(200, { requests: rows.map((r) => ({ collectionId: r['collectionId'], userId: r['userId'], label: r['label'], reason: r['reason'] ?? '', at: r['at'] })) })
}

export async function denyRequest(app: App, userId: string, orgId: string, collectionId: string, target: string): Promise<LambdaResponse> {
  await requireAccess(app, orgId, collectionId, userId, 'manage')
  if (!(await app.store.get(orgPk(orgId), requestSk(collectionId, target)))) throw notFound()
  await app.store.delete(orgPk(orgId), requestSk(collectionId, target))
  await orgEvent(app, orgId, userId, 'access.deny', { collectionId, target })
  await addNote(app, target, 'access-denied', { orgId, collectionId })
  return json(200, { ok: true })
}

/** Marks an item sensitive (D12): the owner and admins are told each time a
 *  member opens, reveals or copies it. Their app reports those (A10). */
export async function setSensitive(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string, itemId: string): Promise<LambdaResponse> {
  await requireAccess(app, orgId, collectionId, userId, 'manage')
  const row = isValidId(itemId) ? await app.store.get(collectionItemsPk(orgId, collectionId), itemSk(itemId)) : null
  if (!row) throw notFound()
  const sensitive = body(event)['sensitive'] === true
  await app.store.put({ ...row, sensitive })
  await orgEvent(app, orgId, userId, sensitive ? 'item.sensitive' : 'item.not-sensitive', { collectionId, itemId })
  return json(200, { sensitive })
}

export async function revokeAccess(app: App, userId: string, orgId: string, collectionId: string, target: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  const a = await access(app, orgId, collectionId, target)
  if (!a) throw notFound()
  if (target !== userId && (await member(app, orgId, target))?.role === 'owner') throw new HttpError(403, 'forbidden', 'Only the owner can give up their own access.')
  await requireAnotherManager(app, orgId, collectionId, (x) => x.userId === target)
  // Still in a group that opens it: they keep what the group gives.
  const via = await bestGroupFor(app, orgId, collectionId, target)
  if (via) {
    if (a.viaGroup) throw conflict('They open this collection through a group. Take them out of the group, or the collection from the group.')
    const { set: _s, until: _u, ...rest } = a
    await app.store.put({ ...rest, ...fromGroup(via) })
    await orgEvent(app, orgId, userId, 'access.change', { collectionId, target })
    return json(200, { ok: true, rotationNeeded: false, viaGroup: via.groupId })
  }
  await app.store.delete(a.pk, a.sk)
  await app.store.put({ ...c, rotationNeeded: true })
  await orgEvent(app, orgId, userId, 'access.revoke', { collectionId, target })
  return json(200, { ok: true, rotationNeeded: true })
}

// ── Who keeps a collection ────────────────────────────────────────────────

const accessRows = async (app: App, orgId: string) => (await app.store.query(orgPk(orgId), ACCESS_PREFIX)) as Access[]

/** Collections only this person can manage for good (a check-out ends). */
function onlyManagerOf(grants: readonly Access[], userId: string): string[] {
  const lasting = grants.filter((a) => a.permission === 'manage' && !a.until)
  return lasting.filter((a) => a.userId === userId && !lasting.some((b) => b.collectionId === a.collectionId && b.userId !== userId)).map((a) => a.collectionId)
}

/** A collection whose last manager lost it could never be shared, renamed or
 *  re-keyed again: the server holds no key to hand to someone else. `losing`
 *  says which grants the change would take manage away from. */
async function requireAnotherManager(app: App, orgId: string, collectionId: string, losing: (a: Access) => boolean): Promise<void> {
  const managing = ((await app.store.query(orgPk(orgId), accessPrefix(collectionId))) as Access[]).filter((a) => a.permission === 'manage' && !a.until)
  if (managing.some(losing) && !managing.some((a) => !losing(a))) {
    throw conflict('Nobody else could manage this collection after that. Give someone else the Manager permission first.')
  }
}

/** The most a person's groups give them in a collection, or null. */
async function bestGroupFor(app: App, orgId: string, collectionId: string, userId: string): Promise<GroupAccess | null> {
  const given = (await app.store.query(orgPk(orgId), groupAccessSk(collectionId, ''))) as GroupAccess[]
  if (!given.length) return null
  const mine = new Set(((await app.store.query(orgPk(orgId), GROUP_PREFIX)) as Group[]).filter((g) => g.members.includes(userId)).map((g) => g.id))
  return given.filter((x) => mine.has(x.groupId))
    .sort((a, b) => RANK[b.permission] - RANK[a.permission] || Number(a.hidePasswords) - Number(b.hidePasswords) || a.groupId.localeCompare(b.groupId))[0] ?? null
}
const fromGroup = (x: GroupAccess) => ({ viaGroup: x.groupId, permission: x.permission, hidePasswords: x.hidePasswords, ...(x.set ? { set: x.set } : {}) })

/** Brings a grant that came through a group in line with the person's groups
 *  now: what the most generous one gives, or nothing. Returns true when their
 *  access ended, so the key is due for rotation. Direct grants are left alone. */
async function settleGroupAccess(app: App, orgId: string, collectionId: string, userId: string): Promise<boolean> {
  const a = (await app.store.get(orgPk(orgId), accessSk(collectionId, userId))) as Access | null
  if (!a?.viaGroup) return false
  const best = await bestGroupFor(app, orgId, collectionId, userId)
  if (!best) { await app.store.delete(a.pk, a.sk); return true }
  const { set: _s, ...rest } = a
  await app.store.put({ ...rest, ...fromGroup(best) })
  return false
}

/** Replaces a collection's key in one step: every current grant gets the new
 *  key sealed to it, every current item is re-encrypted under it, and the
 *  version moves on. The request must match the collection exactly — any
 *  grant or item added meanwhile fails it with 409, and the client retries —
 *  so nothing is left readable only under the retired key. */
export async function rotateCollection(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  const b = body(event)
  if (b['keyVersion'] !== c.keyVersion + 1) throw new HttpError(409, 'conflict', 'The collection key changed; reload and rotate again.')
  const grants = Array.isArray(b['grants']) ? b['grants'] as Record<string, unknown>[] : null
  const itemsIn = Array.isArray(b['items']) ? b['items'] as Record<string, unknown>[] : null
  // Items the rotating member could not decrypt (planted, or damaged) are
  // named here and removed, so one bad item can never block a rotation.
  const drop = (Array.isArray(b['drop']) ? b['drop'] : []).map(String)
  if (!grants || !itemsIn) throw badRequest('grants and items are required.')
  const current = (await app.store.query(orgPk(orgId), accessPrefix(collectionId))) as Access[]
  const stored = await app.store.query(collectionItemsPk(orgId, collectionId), ITEM_PREFIX)
  const same = (a: string[], b2: string[]) => a.length === b2.length && [...a].sort().join() === [...b2].sort().join()
  if (!same(current.map((a) => a.userId), grants.map((g) => String(g['userId'])))) throw new HttpError(409, 'conflict', 'Who can open this collection changed; reload and rotate again.')
  if (!same(stored.map((i) => String(i['id'])), [...itemsIn.map((i) => String(i['id'])), ...drop])) throw new HttpError(409, 'conflict', 'The items changed; reload and rotate again.')
  const version = c.keyVersion + 1
  const sealedGrants = grants.map((g) => ({ userId: String(g['userId']), keyBlob: requireSharedKey(g['keyBlob'], 'keyBlob'), sig: signed(g['signature'], userId) }))
  const sealedItems = itemsIn.map((i) => ({ id: String(i['id']), blob: requireSealed(i['blob'], 'blob') }))
  const at = now(app)
  for (const g of sealedGrants) {
    const a = current.find((x) => x.userId === g.userId)!
    const { signature: _s, signedBy: _b, ...unsigned } = a
    await app.store.put({ ...unsigned, keyBlob: g.keyBlob, keyVersion: version, ...g.sig })
  }
  for (const d of drop) await app.store.delete(collectionItemsPk(orgId, collectionId), itemSk(d))
  for (const i of sealedItems) {
    const old = stored.find((x) => x['id'] === i.id)!
    await app.store.put({ ...old, blob: i.blob, keyVersion: version, updatedAt: at, updatedBy: userId })
  }
  // The old version's recovery copy no longer matches; a new one comes with the rotation.
  const { rotationNeeded: _r, recoveryBlob: _old, ...rest } = c
  const recoveryBlob = b['recoveryBlob'] === undefined ? undefined : requireSharedKey(b['recoveryBlob'], 'recoveryBlob')
  await app.store.put({ ...rest, keyVersion: version, rotatedAt: at, ...(recoveryBlob ? { recoveryBlob } : {}) } as Collection)
  await orgEvent(app, orgId, userId, 'collection.rotate', { collectionId, ...(drop.length ? { target: `${drop.length} unreadable item(s) removed` } : {}) })
  return json(200, { keyVersion: version })
}

// ── Groups ────────────────────────────────────────────────────────────────
// A group is a named set of confirmed members. Granting a collection to a
// group gives each member their own sealed key (tagged viaGroup); adding a
// member to the group later is followed by the client sealing the group's
// collections to them; removing one revokes those grants and marks the
// collections for rotation.

async function requireGroup(app: App, orgId: string, groupId: string): Promise<Group> {
  if (!isValidId(groupId)) throw notFound()
  const g = (await app.store.get(orgPk(orgId), groupSk(groupId))) as Group | null
  if (!g) throw notFound()
  return g
}

/** After a group changed: every grant that came through it is brought in line
 *  with what each person's groups give now. Someone another group still lets in
 *  keeps the collection. Returns the collections that lost somebody. */
async function settleVia(app: App, orgId: string, groupId: string, collectionId?: string, userId?: string): Promise<string[]> {
  const rotate = new Set<string>()
  const rows = (await app.store.query(orgPk(orgId), collectionId ? accessPrefix(collectionId) : ACCESS_PREFIX)) as Access[]
  for (const a of rows) {
    if (a.viaGroup !== groupId || (userId && a.userId !== userId)) continue
    if (await settleGroupAccess(app, orgId, a.collectionId, a.userId)) rotate.add(a.collectionId)
  }
  for (const cid of rotate) {
    const c = (await app.store.get(orgPk(orgId), collectionSk(cid))) as Collection | null
    if (c) await app.store.put({ ...c, rotationNeeded: true })
  }
  return [...rotate]
}

/** Before a group loses people, a collection or itself: no collection may be
 *  left with nobody to manage it. */
async function requireManagersWithout(app: App, orgId: string, groupId: string, collectionId?: string, userId?: string): Promise<void> {
  const losing = (a: Access) => a.viaGroup === groupId && (!userId || a.userId === userId)
  const colls = new Set((await accessRows(app, orgId)).filter((a) => losing(a) && (!collectionId || a.collectionId === collectionId)).map((a) => a.collectionId))
  for (const cid of colls) await requireAnotherManager(app, orgId, cid, losing)
}

export async function groups(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  const me = await requireMember(app, orgId, userId, { confirmed: true })
  // A guest does not see the organization's groups (2d).
  if (me.role === 'guest') return json(200, { groups: [] })
  const rows = await app.store.query(orgPk(orgId))
  const gs = rows.filter((r) => r.sk.startsWith(GROUP_PREFIX)) as Group[]
  const here = new Set(rows.filter((r) => r.sk.startsWith(COLLECTION_PREFIX)).map((r) => r['id']))
  const ga = (rows.filter((r) => r.sk.startsWith(GROUP_ACCESS_PREFIX)) as GroupAccess[]).filter((x) => here.has(x.collectionId))
  return json(200, { groups: gs.map((g) => ({
    id: g.id, nameBlob: g.nameBlob, members: g.members,
    collections: ga.filter((x) => x.groupId === g.id).map((x) => ({ collectionId: x.collectionId, permission: x.permission, hidePasswords: x.hidePasswords, ...(x.set ? { set: x.set } : {}) })),
  })) })
}

export async function createGroup(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const b = body(event)
  const groupId = id(b['id'], 'id')
  const g: Group = { pk: orgPk(orgId), sk: groupSk(groupId), id: groupId, nameBlob: requireSealed(b['nameBlob'], 'nameBlob', 4096), members: [] }
  try { await app.store.put(g, { mustNotExist: true }) } catch (err) { if (err instanceof AlreadyExists) throw conflict('That group exists.'); throw err }
  await orgEvent(app, orgId, userId, 'group.create', { target: groupId })
  return json(201, { id: groupId })
}

export async function deleteGroup(app: App, userId: string, orgId: string, groupId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  await requireGroup(app, orgId, groupId)
  await requireManagersWithout(app, orgId, groupId)
  for (const r of await app.store.query(orgPk(orgId), GROUP_ACCESS_PREFIX)) if (r['groupId'] === groupId) await app.store.delete(r.pk, r.sk)
  await app.store.delete(orgPk(orgId), groupSk(groupId))
  const rotate = await settleVia(app, orgId, groupId)
  await orgEvent(app, orgId, userId, 'group.delete', { target: groupId })
  return json(200, { ok: true, rotationNeeded: rotate })
}

export async function addGroupMember(app: App, userId: string, orgId: string, groupId: string, target: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const g = await requireGroup(app, orgId, groupId)
  const t = await member(app, orgId, target)
  if (!t || t.status !== 'confirmed') throw new HttpError(409, 'conflict', 'Only confirmed members can join a group.')
  if (!g.members.includes(target)) {
    await app.store.put({ ...g, members: [...g.members, target] })
    // Already in through another group: this one may give them more.
    for (const a of (await accessRows(app, orgId)).filter((x) => x.userId === target && x.viaGroup)) await settleGroupAccess(app, orgId, a.collectionId, target)
    await orgEvent(app, orgId, userId, 'group.add', { target, groupId })
  }
  if (t.pendingGroups?.includes(groupId)) await app.store.put({ ...t, pendingGroups: t.pendingGroups.filter((x) => x !== groupId) })
  // The client now seals the group's collections to them (grantAccess with viaGroup).
  const pendingCollections = ((await app.store.query(orgPk(orgId), GROUP_ACCESS_PREFIX)) as GroupAccess[]).filter((x) => x.groupId === groupId)
  return json(200, { ok: true, collections: pendingCollections.map((x) => ({ collectionId: x.collectionId, permission: x.permission, hidePasswords: x.hidePasswords, ...(x.set ? { set: x.set } : {}) })) })
}

export async function removeGroupMember(app: App, userId: string, orgId: string, groupId: string, target: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const g = await requireGroup(app, orgId, groupId)
  if (!g.members.includes(target)) throw notFound()
  await requireManagersWithout(app, orgId, groupId, undefined, target)
  await app.store.put({ ...g, members: g.members.filter((m) => m !== target) })
  const rotate = await settleVia(app, orgId, groupId, undefined, target)
  await orgEvent(app, orgId, userId, 'group.remove', { target, groupId })
  return json(200, { ok: true, rotationNeeded: rotate })
}

/** Grants a collection to a group: one sealed key per member who does not
 *  already have access, all in this request. */
export async function grantGroup(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string, groupId: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  const g = await requireGroup(app, orgId, groupId)
  const b = body(event)
  const set = b['set'] !== undefined ? await findSet(app, orgId, b['set']) : null
  if (!set && !(PERMISSIONS as readonly unknown[]).includes(b['permission'])) throw badRequest('permission must be view, edit or manage.')
  const permission = set ? set.level : b['permission'] as Permission
  const hidePasswords = set ? !set.reveal : b['hidePasswords'] === true
  const setField = set ? { set: set.id } : {}
  const sealed = (Array.isArray(b['grants']) ? b['grants'] : []) as Record<string, unknown>[]
  const need: string[] = []
  for (const m of g.members) if (!(await access(app, orgId, collectionId, m))) need.push(m)
  const given = new Map(sealed.map((x) => [String(x['userId']), requireSharedKey(x['keyBlob'], 'keyBlob')]))
  const sigs = new Map(sealed.map((x) => [String(x['userId']), signed(x['signature'], userId)]))
  const missing = need.filter((m) => !given.has(m))
  if (missing.length) throw new HttpError(409, 'conflict', 'The group\'s members changed; reload and try again.')
  const before = await app.store.get(orgPk(orgId), groupAccessSk(collectionId, groupId))
  if (before && permission !== 'manage') await requireManagersWithout(app, orgId, groupId, collectionId)
  await app.store.put({ pk: orgPk(orgId), sk: groupAccessSk(collectionId, groupId), collectionId, groupId, permission, hidePasswords, ...setField })
  for (const m of need) {
    await app.store.put({ pk: orgPk(orgId), sk: accessSk(collectionId, m), collectionId, userId: m, keyBlob: given.get(m)!, keyVersion: c.keyVersion, permission, hidePasswords, viaGroup: groupId, ...setField, ...sigs.get(m) } as Access)
  }
  // People already in through a group follow what it gives now.
  for (const m of g.members) if (!need.includes(m)) await settleGroupAccess(app, orgId, collectionId, m)
  await orgEvent(app, orgId, userId, before ? 'access.change-group' : 'access.grant-group', { collectionId, target: groupId })
  return json(200, { ok: true, granted: need.length })
}

export async function revokeGroup(app: App, userId: string, orgId: string, collectionId: string, groupId: string): Promise<LambdaResponse> {
  await requireAccess(app, orgId, collectionId, userId, 'manage')
  await requireManagersWithout(app, orgId, groupId, collectionId)
  await app.store.delete(orgPk(orgId), groupAccessSk(collectionId, groupId))
  const rotate = await settleVia(app, orgId, groupId, collectionId)
  await orgEvent(app, orgId, userId, 'access.revoke-group', { collectionId, target: groupId })
  return json(200, { ok: true, rotationNeeded: rotate })
}

// ── Items ─────────────────────────────────────────────────────────────────

export async function items(app: App, userId: string, orgId: string, collectionId: string): Promise<LambdaResponse> {
  await requireAccess(app, orgId, collectionId, userId, 'view')
  const rows = await app.store.query(collectionItemsPk(orgId, collectionId), ITEM_PREFIX)
  return json(200, { items: rows.map((r) => ({ id: r['id'], blob: r['blob'], keyVersion: r['keyVersion'], updatedAt: r['updatedAt'], ...(r['sensitive'] ? { sensitive: true } : {}) })) })
}

export async function putItem(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string, itemId: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'edit')
  if (!isValidId(itemId)) throw badRequest('item id must be an identifier.')
  const b = body(event)
  const blob = requireSealed(b['blob'], 'blob')
  // Items are written under the current key version only, so a member who
  // still holds a rotated-away key cannot add anything readable to it.
  if (b['keyVersion'] !== c.keyVersion) throw new HttpError(409, 'conflict', 'The collection key changed; reload and try again.')
  const existing = await app.store.get(collectionItemsPk(orgId, collectionId), itemSk(itemId))
  requireUnchanged(b['base'], existing)
  const at = now(app)
  await app.store.put({ pk: collectionItemsPk(orgId, collectionId), sk: itemSk(itemId), id: itemId, blob, keyVersion: c.keyVersion, createdAt: existing?.['createdAt'] ?? at, updatedAt: at, updatedBy: userId, ...(existing?.['sensitive'] ? { sensitive: true } : {}) })
  // A changed password clears the "someone who left could have seen it" mark.
  if (b['passwordChanged'] === true) await app.store.delete(orgPk(orgId), staleSk(collectionId, itemId))
  await orgEvent(app, orgId, userId, existing ? 'item.edit' : 'item.create', { collectionId, itemId })
  return json(200, { id: itemId })
}

export async function deleteItem(app: App, userId: string, orgId: string, collectionId: string, itemId: string): Promise<LambdaResponse> {
  await requireAccess(app, orgId, collectionId, userId, 'edit')
  if (!isValidId(itemId)) throw notFound()
  await app.store.delete(collectionItemsPk(orgId, collectionId), itemSk(itemId))
  await app.store.delete(orgPk(orgId), staleSk(collectionId, itemId))
  await orgEvent(app, orgId, userId, 'item.delete', { collectionId, itemId })
  return json(200, { ok: true })
}

// ── Organization recovery key (decisions/0026) ─────────────────────────────

const RECOVER_LIMIT: Limit = { max: 5, windowSeconds: 3600 }
const PUBLIC_KEY = /^[A-Za-z0-9_-]{87}$/   // 65 bytes, base64url

/** The owner sets (or replaces) the recovery key: its public key, the escrow
 *  of its private key, the verifier, the org key sealed to it, and the
 *  collection keys their app could seal to it. */
export async function setRecovery(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { owner: true })
  const b = body(event)
  const publicKey = typeof b['publicKey'] === 'string' && PUBLIC_KEY.test(b['publicKey']) ? b['publicKey'] : null
  if (!publicKey) throw badRequest('publicKey must be a P-256 public key.')
  const escrow = requireSealed(b['escrow'], 'escrow', 4096)
  const verifier = typeof b['verifier'] === 'string' && /^[A-Za-z0-9_-]{43}$/.test(b['verifier']) ? b['verifier'] : null
  if (!verifier) throw badRequest('verifier must be a SHA-256 digest.')
  const orgKeyRecovery = requireSharedKey(b['orgKeyRecovery'], 'orgKeyRecovery')
  const blobs = Array.isArray(b['collections']) ? (b['collections'] as Record<string, unknown>[]) : []
  const meta = await app.store.get(orgPk(orgId), ORG_META_SK)
  if (!meta) throw notFound()
  // A new key replaces every old copy: drop them first, then write the new ones.
  for (const c of (await app.store.query(orgPk(orgId), COLLECTION_PREFIX)) as Collection[]) {
    const given = blobs.find((x) => x['id'] === c.id)
    const { recoveryBlob: _o, ...rest } = c
    await app.store.put({ ...rest, ...(given ? { recoveryBlob: requireSharedKey(given['recoveryBlob'], 'recoveryBlob') } : {}) } as Collection)
  }
  await app.store.put({ ...meta, recovery: { publicKey, escrow, verifier, orgKeyRecovery, createdAt: now(app), createdBy: userId } })
  await orgEvent(app, orgId, userId, 'recovery.set')
  return json(200, { ok: true })
}

/** What a member needs to attempt recovery: everything here is ciphertext
 *  only the recovery key opens. Any member, confirmed or not. */
export async function getRecovery(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId)
  const meta = await app.store.get(orgPk(orgId), ORG_META_SK)
  const r = meta?.['recovery'] as Record<string, unknown> | undefined
  if (!r) throw notFound()
  const colls = (await app.store.query(orgPk(orgId), COLLECTION_PREFIX)) as Collection[]
  return json(200, {
    publicKey: r['publicKey'], escrow: r['escrow'], orgKeyRecovery: r['orgKeyRecovery'], createdAt: r['createdAt'],
    collections: colls.map((c) => ({ id: c.id, keyVersion: c.keyVersion, recoveryBlob: c.recoveryBlob ?? null })),
  })
}

/** Someone who manages a collection adds its missing recovery copy. */
export async function setCollectionRecovery(app: App, userId: string, event: LambdaEvent, orgId: string, collectionId: string): Promise<LambdaResponse> {
  const { c } = await requireAccess(app, orgId, collectionId, userId, 'manage')
  const b = body(event)
  if (b['keyVersion'] !== c.keyVersion) throw new HttpError(409, 'conflict', 'The collection key changed; reload and try again.')
  await app.store.put({ ...c, recoveryBlob: requireSharedKey(b['recoveryBlob'], 'recoveryBlob') })
  return json(200, { ok: true })
}

/** Recovery: a member proves the recovery key and hands over the org key and
 *  collection keys, opened from their recovery copies and re-sealed to
 *  themselves. They become the owner; the previous owner becomes an admin;
 *  everyone who manages the organization is told. */
export async function recoverOrg(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  const me = await requireMember(app, orgId, userId)
  await enforce(app.store, 'org-recover', `${orgId}:${userId}`, RECOVER_LIMIT, app.now())
  const meta = await app.store.get(orgPk(orgId), ORG_META_SK)
  const r = meta?.['recovery'] as Record<string, unknown> | undefined
  if (!r) throw notFound()
  const b = body(event)
  const auth = typeof b['auth'] === 'string' ? Buffer.from(b['auth'], 'base64url') : Buffer.alloc(0)
  const digest = createHash('sha256').update(auth).digest()
  const want = Buffer.from(String(r['verifier']), 'base64url')
  if (auth.length !== 32 || want.length !== digest.length || !timingSafeEqual(digest, want)) {
    await orgEvent(app, orgId, userId, 'recovery.refused')
    throw new HttpError(403, 'forbidden', 'That is not this organization\'s recovery key.')
  }
  const orgKeyBlob = requireSharedKey(b['orgKeyBlob'], 'orgKeyBlob')
  const grants = Array.isArray(b['grants']) ? (b['grants'] as Record<string, unknown>[]) : []
  if (me.publicKey !== (await publicKeyOf(app, userId))) throw conflict('Your identity key changed; sign in again first.')
  for (const m of (await app.store.query(orgPk(orgId), ORG_MEMBER_PREFIX)) as Member[]) {
    if (m.role === 'owner' && m.userId !== userId) await app.store.put({ ...m, role: 'admin' })
  }
  const mySigning = await signingKeyOf(app, userId)
  await app.store.put({ ...me, role: 'owner', status: 'confirmed', orgKeyBlob, confirmedAt: me.confirmedAt ?? now(app), ...(mySigning ? { signingPublicKey: mySigning } : {}) })
  let restored = 0
  for (const g of grants) {
    const c = (await app.store.get(orgPk(orgId), collectionSk(String(g['collectionId'] ?? '')))) as Collection | null
    if (!c || g['keyVersion'] !== c.keyVersion) continue
    await app.store.put({ pk: orgPk(orgId), sk: accessSk(c.id, userId), collectionId: c.id, userId, keyBlob: requireSharedKey(g['keyBlob'], 'keyBlob'), keyVersion: c.keyVersion, permission: 'manage', hidePasswords: false, ...signed(g['signature'], userId) } as Access)
    restored++
  }
  await orgEvent(app, orgId, userId, 'org.recover', { target: me.label })
  await addNotes(app, await managers(app, orgId, userId), 'org-recovered', { orgId, who: me.label })
  return json(200, { ok: true, restored })
}

// ── Signed key grants (decisions/0025) ─────────────────────────────────────

async function signingKeyOf(app: App, userId: string): Promise<string | null> {
  const profile = await app.store.get(userPk(userId), PROFILE_SK)
  return typeof profile?.['signingPublicKey'] === 'string' ? profile['signingPublicKey'] : null
}

/** An admin re-confirms a member whose fingerprint changed because a signing
 *  key was added: the snapshot is updated to the keys the admin compared. */
export async function reconfirmMember(app: App, userId: string, orgId: string, target: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  const m = await member(app, orgId, target)
  if (!m || m.status !== 'confirmed') throw notFound()
  if ((await publicKeyOf(app, target)) !== m.publicKey) throw conflict('This member\'s identity key changed. Remove them and invite again.')
  const signingPublicKey = await signingKeyOf(app, target)
  if (!signingPublicKey) throw conflict('This member has no signing key yet; it is added at their next unlock.')
  await app.store.put({ ...m, signingPublicKey })
  await orgEvent(app, orgId, userId, 'member.reconfirm', { target })
  return json(200, { ok: true })
}

/** The owner endorses an admin's keys to sign grants (or replaces it). */
export async function endorseAdmin(app: App, userId: string, event: LambdaEvent, orgId: string, target: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { owner: true })
  const m = await member(app, orgId, target)
  if (!m || m.role !== 'admin') throw notFound()
  const endorsement = optSignature(body(event)['endorsement'])
  if (!endorsement) throw badRequest('endorsement is required.')
  await app.store.put({ ...m, endorsement })
  return json(200, { ok: true })
}

/** A member's sealed trust store for an organization: the owner signing key
 *  they pinned, and whether unsigned grants are refused from now on. Sealed
 *  with their vault key; the server stores what it cannot read or forge. */
export async function getTrust(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId)
  const row = await app.store.get(userPk(userId), `TRUST#${orgId}`)
  return json(200, { blob: row?.['blob'] ?? null })
}

export async function putTrust(app: App, userId: string, event: LambdaEvent, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId)
  await app.store.put({ pk: userPk(userId), sk: `TRUST#${orgId}`, blob: requireSealed(body(event)['blob'], 'blob', 4096) })
  return json(200, { ok: true })
}

// ── Permission sets: list, save, remove (2b) ───────────────────────────────────

export async function listPermissionSets(app: App, userId: string, orgId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { confirmed: true })
  return json(200, { sets: [...BUILTIN_SETS, ...(await customSets(app, orgId))] })
}

export async function putPermissionSet(app: App, userId: string, event: LambdaEvent, orgId: string, setId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  if (BUILTIN_SETS.some((x) => x.id === setId)) throw badRequest('The built-in sets cannot be changed.')
  if (!isValidId(setId)) throw notFound()
  const b = body(event)
  const name = label(b['name'], 'name')
  if (!name) throw badRequest('name is required.')
  if (!(PERMISSIONS as readonly unknown[]).includes(b['level'])) throw badRequest('level must be view, edit or manage.')
  const existing = await customSets(app, orgId)
  if (!existing.some((x) => x.id === setId) && existing.length >= MAX_SETS) throw badRequest(`At most ${MAX_SETS} permission sets.`)
  if ([...BUILTIN_SETS, ...existing].some((x) => x.id !== setId && x.name.toLowerCase() === name.toLowerCase())) throw conflict('A permission set with that name exists.')
  // Making a set that managers hold into less: each collection keeps one.
  if (b['level'] !== 'manage' && existing.find((x) => x.id === setId)?.level === 'manage') {
    for (const cid of new Set((await accessRows(app, orgId)).filter((a) => a.set === setId).map((a) => a.collectionId))) {
      await requireAnotherManager(app, orgId, cid, (a) => a.set === setId)
    }
  }
  const set = { id: setId, name, level: b['level'] as Permission, reveal: b['reveal'] === true, fill: b['fill'] !== false, export: b['export'] === true }
  await app.store.put({ pk: orgPk(orgId), sk: psetSk(setId), ...set })
  // Grants already given with this set follow it: level and hide-passwords.
  for (const a of (await app.store.query(orgPk(orgId))).filter((r) => r['set'] === setId)) {
    await app.store.put({ ...a, permission: set.level, hidePasswords: !set.reveal })
  }
  await orgEvent(app, orgId, userId, 'policies.change', { target: `permission set ${name}` })
  return json(200, { set })
}

export async function deletePermissionSet(app: App, userId: string, orgId: string, setId: string): Promise<LambdaResponse> {
  await requireMember(app, orgId, userId, { admin: true })
  if (BUILTIN_SETS.some((x) => x.id === setId)) throw badRequest('The built-in sets cannot be removed.')
  if (!isValidId(setId)) throw notFound()
  const inUse = (await app.store.query(orgPk(orgId))).filter((r) => r['set'] === setId && !r.sk.startsWith(PSET_PREFIX)).length
  if (inUse) throw conflict(`This set is given in ${inUse} place${inUse === 1 ? '' : 's'}. Change those first.`)
  await app.store.delete(orgPk(orgId), psetSk(setId))
  return json(200, { ok: true })
}
