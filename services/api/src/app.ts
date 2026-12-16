// Routing table. Kept separate from the Lambda entry point so that tests can
// drive the same routes against an in-memory store, with no AWS involved.

import * as travel from './travel.js'
import { refuseIfGated } from './edition.js'
import { randomUUID } from 'node:crypto'

import type { App } from './context.js'
import { requireLiveSession } from './context.js'
import { type LambdaEvent, type LambdaResponse, errorResponse, json } from './http.js'
import { API_LIMIT, enforce } from './ratelimit.js'
import { countedSignIn } from './stats.js'
import { reauth, requireSudo } from './sudo.js'
import * as apiTokens from './apitokens.js'
import * as scim from './routes/scim.js'
import { authenticateToken, requireScope, usesApiToken } from './apitokens.js'
import * as tenants from './routes/tenants.js'
import * as insights from './routes/insights.js'
import { Router } from './router.js'
import { openapi } from './openapi.js'
import * as account from './routes/account.js'
import * as admin from './routes/admin.js'
import type { Permission, Role } from './roles.js'
import * as auth from './routes/auth.js'
import * as backups from './routes/backups.js'
import * as desk from './routes/desk.js'
import * as emergency from './routes/emergency.js'
import * as orgs from './routes/orgs.js'
import * as prefs from './routes/prefs.js'
import * as shares from './routes/shares.js'
import * as attachments from './routes/attachments.js'
import * as webauthn from './routes/webauthn.js'
import * as passkeys from './routes/passkeys.js'
import * as sso from './routes/sso.js'
import * as icons from './routes/icons.js'
import * as accounts from './routes/accounts.js'
import * as signup from './routes/signup.js'
import { breachRange } from './breach.js'
import { listNotes, readNotes } from './inbox.js'
import { metricsRoute, recordRequest } from './metrics.js'
import * as sessions from './routes/sessions.js'
import * as site from './routes/site.js'
import * as vault from './routes/vault.js'

export function buildRouter(app: App): Router {
  const router = new Router()
  // Features this edition does not have are refused before any route runs
  // (decisions/0030).
  const handle = router.handle.bind(router)
  router.handle = async (event) => { refuseIfGated(app.config.edition, event.rawPath); return handle(event) }

  router.get('/api/instance', () => admin.instanceRoute(app), 'This server\'s name, support contact and registration mode')
  router.get('/api/health', async () => json(200, { status: 'ok' }), 'Liveness check')
  router.get('/api/openapi.json', async () => json(200, openapi(router)), 'This document')

  router.post('/api/auth/prelogin', ({ event }) => auth.prelogin(app, event), 'KDF parameters for an address (a decoy for unknown ones)')
  router.post('/api/auth/register', ({ event }) => countedSignIn(app, () => auth.register(app, event), 'signup'), 'Create an account')
  router.post('/api/auth/login', ({ event }) => countedSignIn(app, () => auth.login(app, event)), 'Sign in with the auth key (and second factor)')
  router.post('/api/auth/account/prelogin', ({ event }) => accounts.prelogin(app, event), 'The account password\'s settings (a decoy for an unknown address)')
  router.post('/api/auth/account/login', ({ event }) => countedSignIn(app, () => accounts.login(app, event), null), 'Sign in to the account (account password, second factor): an account token')
  router.post('/api/auth/account/session', ({ event }) => accounts.session(app, event), 'Check an account sign-in; returns its replacement and the KDF settings')
  router.post('/api/auth/account/signout', ({ event }) => accounts.signOut(app, event), 'End an account sign-in')
  router.post('/api/auth/account/forgot', ({ event }) => accounts.forgot(app, event), 'Email a link to reset the account password')
  router.post('/api/auth/account/reset', ({ event }) => accounts.reset(app, event), 'Set a new account password with the emailed code')
  router.post('/api/auth/account/signup', ({ event }) => signup.signup(app, event), 'Start creating an account: a 6-digit code by email (decisions/0037)')
  router.post('/api/auth/account/signup/verify', ({ event }) => signup.verify(app, event), 'Finish creating an account with the emailed code; no vault yet')
  router.post('/api/auth/vault/status', ({ event }) => signup.status(app, event), 'For an account with no vault: approved, requested, and the registration setting')
  router.post('/api/auth/vault/request', ({ event }) => signup.requestVault(app, event), 'Ask the operator for a vault')
  router.post('/api/auth/unlock', ({ event }) => countedSignIn(app, () => accounts.unlock(app, event)), 'Unlock with the master password\'s proof and an account token: a vault session')
  router.get('/api/auth/sso/start', ({ event }) => sso.start(app, event), 'Single sign-on: redirect to the identity provider (decisions/0021)')
  router.get('/api/auth/sso/callback', ({ event }) => sso.callback(app, event), 'Single sign-on: the identity provider\'s answer; redirects to the app with a ticket')
  router.post('/api/auth/sso/saml/acs', ({ event }) => sso.samlAcs(app, event), 'SAML single sign-on: the identity provider posts its signed response; redirects to the app with a ticket')
  router.get('/api/auth/sso/saml/metadata', () => sso.samlMetadata(app), 'SAML single sign-on: this server\'s service provider metadata')
  // Website icons for items (design refresh): no sign-in, by host name only.
  router.get('/api/icons/:host', ({ event, param }) => icons.icon(app, event, param), 'A website\'s icon (PNG, ICO, JPEG, GIF or WebP), fetched and cached by the server; no sign-in')
  router.post('/api/auth/sso/ticket', ({ event }) => sso.ticketInfo(app, event), 'Which account a single sign-on ticket is for')
  router.post('/api/auth/passkey-login/options', ({ event }) => passkeys.loginOptions(app, event), 'Start signing in with a passkey (no account named)')
  router.post('/api/auth/passkey-login', ({ event }) => passkeys.login(app, event), 'Sign in with a passkey; returns the passkey-wrapped vault key')
  router.post('/api/auth/recovery-login', ({ event }) => auth.recoveryLogin(app, event), 'Sign in with the recovery key\'s proof')
  router.post('/api/auth/refresh', ({ event }) => auth.refresh(app, event), 'Rotate a refresh token for a new session pair')
  router.post('/api/desk/requests', ({ event }) => desk.publicRequest(app, event), 'Ask for access, or for help signing in (no account needed)')
  router.post('/api/auth/signout', ({ event }) => auth.signOut(app, event), 'End the session a refresh token belongs to')

  // Everything below needs a valid access token.
  const authed =
    (handler: (userId: string, event: LambdaEvent, param: string) => Promise<LambdaResponse>) =>
    Object.assign(async ({ event, param }: { event: LambdaEvent; param: string }) => {
      const { userId } = await requireLiveSession(app, event)
      await enforce(app.store, 'api', userId, API_LIMIT, app.now())
      return handler(userId, event, param)
    }, { auth: 'access' as const })

  // The same, for routes with several path parameters.
  const authedP =
    (handler: (userId: string, event: LambdaEvent, params: string[]) => Promise<LambdaResponse>) =>
    Object.assign(async ({ event, params }: { event: LambdaEvent; params: string[] }) => {
      const { userId } = await requireLiveSession(app, event)
      await enforce(app.store, 'api', userId, API_LIMIT, app.now())
      return handler(userId, event, params)
    }, { auth: 'access' as const })

  router.post('/api/auth/logout', authed((u, e) => auth.logout(app, u, e)), 'Revoke one session, or all of them')
  router.put('/api/auth/password-score', authed((u, e) => auth.setPasswordScore(app, u, e)), 'Report the master password\'s strength score, for organization and server policies')
  router.get('/api/auth/me', authed((u) => auth.me(app, u)), 'Profile, KDF parameters and wrapped vault key')
  router.post('/api/auth/change-password', authed((u, e) => auth.changePassword(app, u, e)), 'Rewrap the vault key under a new master password')
  router.post('/api/auth/recovery/rotate', authed((u, e) => auth.rotateRecovery(app, u, e)), 'Replace the recovery key')
  router.get('/api/account/alerts', authed((u) => account.getAlerts(app, u)), 'My email alert settings')
  router.put('/api/account/alerts', authed((u, e) => account.putAlerts(app, u, e)), 'Turn the sign-in email on or off')
  router.post('/api/account/delete', authed((u, e) => account.deleteOwnAccount(app, u, e)), 'Delete my own account (master password and second factor required)')
  router.put('/api/keys/identity', authed((u, e) => auth.setIdentity(app, u, e)), 'Store the identity key pair (once)')
  router.post('/api/auth/identity/signing', authed((u, e) => auth.setSigningKey(app, u, e)), 'Enrol my signing key (once)')
  router.put('/api/auth/account/password', authed((u, e) => accounts.setPassword(app, u, e)), 'Set (first time) or change the account password')
  router.post('/api/auth/2fa/setup', authed((u, e) => auth.setupTwoFactor(app, u, e)), 'Start TOTP enrolment')
  router.post('/api/auth/2fa/enable', authed((u, e) => auth.enableTwoFactor(app, u, e)), 'Confirm TOTP enrolment; returns recovery codes')
  router.post('/api/auth/2fa/disable', authed((u, e) => auth.disableTwoFactor(app, u, e)), 'Turn two-factor sign-in off')
  router.post('/api/auth/2fa/webauthn/options', authed((u, e) => webauthn.registerOptions(app, u, e)), 'Start adding a passkey or security key (master password required)')
  router.post('/api/auth/2fa/webauthn', authed((u, e) => webauthn.register(app, u, e)), 'Finish adding a passkey or security key')
  router.post('/api/auth/2fa/webauthn/:id/remove', authed((u, e, id) => webauthn.removeKey(app, u, e, id)), 'Remove a passkey or security key (password and second factor)')
  router.post('/api/auth/passkeys/options', authed((u, e) => passkeys.enrolOptions(app, u, e)), 'Start adding a passkey that unlocks the vault (master password required)')
  router.post('/api/auth/passkeys', authed((u, e) => passkeys.enrol(app, u, e)), 'Finish adding a passkey, with the vault key it wraps')
  router.delete('/api/auth/passkeys/:id', authed((u, e, id) => passkeys.remove(app, u, e, id)), 'Remove a passkey that unlocks the vault')
  router.post('/api/auth/2fa/recovery-codes', authed((u, e) => auth.regenerateRecoveryCodes(app, u, e)), 'Replace the two-factor recovery codes')

  router.get('/api/sessions', authed((_u, e) => sessions.list(app, e)), 'Signed-in devices')
  router.put('/api/sessions/:id/name', authed((u, e, id) => sessions.rename(app, u, e, id)), 'Name a device')
  router.delete('/api/sessions/:id', authed((u, e, id) => sessions.revoke(app, u, e, id)), 'Sign a device out')

  router.get('/api/desk/tickets', authed((u) => desk.myTickets(app, u)), 'My support tickets')
  router.post('/api/desk/tickets', authed((u, e) => desk.createTicket(app, u, e)), 'Open a support ticket')
  router.get('/api/desk/tickets/:id', authed((u, _e, id) => desk.getMyTicket(app, u, id)), 'One of my tickets and its conversation')
  router.post('/api/desk/tickets/:id/messages', authed((u, e, id) => desk.replyAsRequester(app, u, e, id)), 'Reply to my ticket')
  router.post('/api/desk/tickets/:id/close', authed((u, _e, id) => desk.closeAsRequester(app, u, id)), 'Close my ticket')

  // Emergency access (routes/emergency.ts).
  router.get('/api/emergency', authed((u) => emergency.mine(app, u)), 'People who may request access to my vault')
  router.post('/api/emergency', authed((u, e) => emergency.create(app, u, e)), 'Name a trusted contact for emergency access')
  router.get('/api/emergency/trusted', authed((u) => emergency.trusted(app, u)), 'Vaults I may request access to, and invitations')
  router.post('/api/emergency/:id/accept', authed((u, _e, id) => emergency.accept(app, u, id)), 'Accept being a trusted contact')
  router.post('/api/emergency/:id/decline', authed((u, _e, id) => emergency.decline(app, u, id)), 'Decline an invitation, or stop being someone\'s trusted contact')
  router.post('/api/emergency/:id/confirm', authed((u, e, id) => emergency.confirm(app, u, e, id)), 'Confirm a contact by fingerprint: seal my vault key to them')
  router.post('/api/emergency/:id/request', authed((u, e, id) => emergency.request(app, u, e, id)), 'Request emergency access')
  router.post('/api/emergency/:id/approve', authed((u, _e, id) => emergency.decide(app, u, id, true)), 'Approve a pending request now')
  router.post('/api/emergency/:id/reject', authed((u, _e, id) => emergency.decide(app, u, id, false)), 'Reject a pending request, or end access that is open')
  router.delete('/api/emergency/:id', authed((u, _e, id) => emergency.revoke(app, u, id)), 'Remove a trusted contact')
  router.get('/api/emergency/:id/attachments/:fileId', authedP((u, _e, p) => emergency.attachment(app, u, p[0]!, p[1]!)), 'A file attached to one of the grantor\'s items, sealed, once access is open')
  router.get('/api/emergency/:id/vault', authed((u, e, id) => emergency.vault(app, u, e, id)), 'The grantor\'s sealed vault, read-only, once access is open')

  // Organizations, collections and shared items (routes/orgs.ts).
  router.get('/api/orgs', authed((u) => orgs.myOrgs(app, u)), 'My organizations, with my sealed org key')
  router.post('/api/orgs', authed((u, e) => orgs.createOrg(app, u, e)), 'Create an organization')
  router.get('/api/orgs/invitations', authed((u) => orgs.myInvitations(app, u)), 'Invitations waiting for me')
  router.delete('/api/orgs/:org', authedP((u, _e, [o]) => orgs.deleteOrg(app, u, o!)), 'Delete an organization (owner)')
  router.get('/api/orgs/:org/stale', authedP((u, _e, [o]) => orgs.staleItems(app, u, o!)), 'Items whose password someone who left could have seen')
  router.put('/api/orgs/:org/recovery', authedP((u, e, [o]) => orgs.setRecovery(app, u, e, o!)), 'Set or replace the organization recovery key (owner)')
  router.get('/api/orgs/:org/recovery', authedP((u, _e, [o]) => orgs.getRecovery(app, u, o!)), 'The recovery escrow and copies (ciphertext only the recovery key opens)')
  router.post('/api/orgs/:org/recover', authedP((u, e, [o]) => orgs.recoverOrg(app, u, e, o!)), 'Recover an organization with its recovery key')
  router.put('/api/orgs/:org/collections/:coll/recovery-blob', authedP((u, e, [o, c]) => orgs.setCollectionRecovery(app, u, e, o!, c!)), 'Add a collection key copy sealed to the recovery key')
  router.post('/api/orgs/:org/members/:user/reconfirm', authedP((u, _e, [o, t]) => orgs.reconfirmMember(app, u, o!, t!)), 'Re-confirm a member whose fingerprint changed (signing key added)')
  router.post('/api/orgs/:org/members/:user/endorse', authedP((u, e, [o, t]) => orgs.endorseAdmin(app, u, e, o!, t!)), 'The owner endorses an admin to sign grants')
  router.get('/api/orgs/:org/trust', authedP((u, _e, [o]) => orgs.getTrust(app, u, o!)), 'My sealed trust store for this organization')
  router.put('/api/orgs/:org/trust', authedP((u, e, [o]) => orgs.putTrust(app, u, e, o!)), 'Save my sealed trust store for this organization')
  router.post('/api/orgs/:org/accept', authedP((u, _e, [o]) => orgs.acceptInvite(app, u, o!)), 'Accept an invitation')
  router.post('/api/orgs/:org/decline', authedP((u, _e, [o]) => orgs.declineInvite(app, u, o!)), 'Decline an invitation')
  router.get('/api/orgs/:org/members', authedP((u, _e, [o]) => orgs.members(app, u, o!)), 'Members, with public keys, and pending invitations')
  router.get('/api/orgs/:org/permission-sets', authedP((u, _e, [o]) => orgs.listPermissionSets(app, u, o!)), 'Built-in and custom permission sets')
  router.put('/api/orgs/:org/permission-sets/:id', authedP((u, e, [o, i]) => orgs.putPermissionSet(app, u, e, o!, i!)), 'Create or change a custom permission set (admins)')
  router.delete('/api/orgs/:org/permission-sets/:id', authedP((u, _e, [o, i]) => orgs.deletePermissionSet(app, u, o!, i!)), 'Remove a custom permission set that is not in use (admins)')
  router.post('/api/orgs/:org/invites', authedP((u, e, [o]) => orgs.invite(app, u, e, o!)), 'Invite someone by email address, or an existing account by id (business: with a sign-up code)')
  router.delete('/api/orgs/:org/invites/:digest', authedP((u, _e, [o, d]) => orgs.withdrawInvite(app, u, o!, d!)), 'Withdraw an invitation')
  router.post('/api/orgs/:org/members/:user/confirm', authedP((u, e, [o, t]) => orgs.confirmMember(app, u, e, o!, t!)), 'Confirm a member by fingerprint: send them the org key')
  router.put('/api/orgs/:org/members/:user', authedP((u, e, [o, t]) => orgs.setMemberRole(app, u, e, o!, t!)), 'Change a member\'s role (owner)')
  router.delete('/api/orgs/:org/members/:user', authedP((u, _e, [o, t]) => orgs.removeMember(app, u, o!, t!)), 'Remove a member, or leave')
  router.put('/api/orgs/:org/policies', authedP((u, e, [o]) => orgs.setPolicies(app, u, e, o!)), 'Set the organization\'s policies')
  router.get('/api/orgs/:org/compliance', authedP((u, _e, [o]) => orgs.compliance(app, u, o!)), 'Which members do not meet the policies')
  router.post('/api/orgs/:org/events', authedP((u, e, [o]) => orgs.reportEvent(app, u, e, o!)), 'Report opening, revealing or copying a shared item')
  router.get('/api/orgs/:org/events', authedP((u, _e, [o]) => orgs.events(app, u, o!)), 'The organization\'s access audit (admins)')
  router.get('/api/orgs/:org/groups', authedP((u, _e, [o]) => orgs.groups(app, u, o!)), 'Groups, their members and the collections granted to them')
  router.post('/api/orgs/:org/groups', authedP((u, e, [o]) => orgs.createGroup(app, u, e, o!)), 'Create a group')
  router.delete('/api/orgs/:org/groups/:group', authedP((u, _e, [o, g]) => orgs.deleteGroup(app, u, o!, g!)), 'Delete a group and the access it granted')
  router.put('/api/orgs/:org/groups/:group/members/:user', authedP((u, _e, [o, g, t]) => orgs.addGroupMember(app, u, o!, g!, t!)), 'Add a member to a group')
  router.delete('/api/orgs/:org/groups/:group/members/:user', authedP((u, _e, [o, g, t]) => orgs.removeGroupMember(app, u, o!, g!, t!)), 'Remove a member from a group')
  router.put('/api/orgs/:org/collections/:coll/groups/:group', authedP((u, e, [o, c, g]) => orgs.grantGroup(app, u, e, o!, c!, g!)), 'Grant a collection to a group')
  router.delete('/api/orgs/:org/collections/:coll/groups/:group', authedP((u, _e, [o, c, g]) => orgs.revokeGroup(app, u, o!, c!, g!)), 'Revoke a group\'s access to a collection')
  router.get('/api/orgs/:org/collections', authedP((u, _e, [o]) => orgs.collections(app, u, o!)), 'Collections, with my sealed key for each I can open')
  router.post('/api/orgs/:org/collections', authedP((u, e, [o]) => orgs.createCollection(app, u, e, o!)), 'Create a collection')
  router.put('/api/orgs/:org/collections/:coll', authedP((u, e, [o, c]) => orgs.renameCollection(app, u, e, o!, c!)), 'Rename a collection')
  router.delete('/api/orgs/:org/collections/:coll', authedP((u, _e, [o, c]) => orgs.deleteCollection(app, u, o!, c!)), 'Delete a collection and its items')
  router.post('/api/orgs/:org/collections/:coll/rotate', authedP((u, e, [o, c]) => orgs.rotateCollection(app, u, e, o!, c!)), 'Replace a collection key: re-sealed grants and re-encrypted items, all at once')
  router.get('/api/orgs/:org/collections/:coll/access', authedP((u, _e, [o, c]) => orgs.collectionAccess(app, u, o!, c!)), 'Who can open a collection')
  router.put('/api/orgs/:org/collections/:coll/access/:user', authedP((u, e, [o, c, t]) => orgs.grantAccess(app, u, e, o!, c!, t!)), 'Grant or change a member\'s access')
  router.delete('/api/orgs/:org/collections/:coll/access/:user', authedP((u, _e, [o, c, t]) => orgs.revokeAccess(app, u, o!, c!, t!)), 'Revoke a member\'s access')
  router.get('/api/orgs/:org/collections/:coll/items', authedP((u, _e, [o, c]) => orgs.items(app, u, o!, c!)), 'The sealed items in a collection')
  router.put('/api/orgs/:org/collections/:coll/items/:item', authedP((u, e, [o, c, i]) => orgs.putItem(app, u, e, o!, c!, i!)), 'Create or replace a sealed item')
  router.delete('/api/orgs/:org/collections/:coll/items/:item', authedP((u, _e, [o, c, i]) => orgs.deleteItem(app, u, o!, c!, i!)), 'Delete an item')

  router.get('/api/vault', authed((u) => vault.getVault(app, u)), 'Every sealed entry and folder')
  router.put('/api/vault/entries/:id', authed((u, e, id) => vault.putEntry(app, u, e, id)), 'Create or replace a sealed entry')
  router.delete('/api/vault/entries/:id', authed((u, _e, id) => vault.deleteEntry(app, u, id)), 'Delete an entry and its history')
  router.post('/api/vault/entries/:id/move', authed((u, e, id) => vault.moveEntry(app, u, e, id)), 'Move an entry and its history to another vault, re-sealed')
  router.put('/api/vault/vaults/:id', authed((u, e, id) => vault.putVault(app, u, e, id)), 'Create or rename one of the account\'s vaults')
  router.get('/api/vault/travel', authed((u) => travel.readTravel(app, u)), 'Travel mode: on or off, and the vaults safe for travel')
  router.put('/api/vault/travel', authed((u, e) => travel.writeTravel(app, u, e)), 'Turn travel mode on or off, or mark vaults safe; revealing a vault needs the master password again')
  router.delete('/api/vault/vaults/:id', authed((u, _e, id) => vault.deleteVault(app, u, id)), 'Delete an empty vault')
  router.put('/api/vault/folders/:id', authed((u, e, id) => vault.putFolder(app, u, e, id)), 'Create or replace a sealed folder')
  router.delete('/api/vault/folders/:id', authed((u, _e, id) => vault.deleteFolder(app, u, id)), 'Delete a folder')
  router.get('/api/vault/history/:id', authed((u, _e, id) => vault.getHistory(app, u, id)), 'Previous versions of an entry')
  router.post('/api/vault/import', authed((u, e) => vault.bulkImport(app, u, e)), 'Create many sealed items at once; never overwrites')
  router.post('/api/vault/history/:id', authed((u, e, id) => vault.addHistory(app, u, e, id)), 'Add a sealed previous version')
  router.post('/api/shares', authed((u, e) => shares.createShare(app, u, e)), 'Create a share link for one item (sealed in the browser; the key stays in the link)')
  router.get('/api/shares', authed((u) => shares.listShares(app, u)), 'My share links and their status')
  router.delete('/api/shares/:id', authed((u, _e, id) => shares.revokeShare(app, u, id)), 'Revoke one of my share links')
  router.post('/api/shares/:id/open', ({ event, param }) => shares.openShare(app, event, param), 'Open a share link (no account needed; counts one view)')
  router.get('/api/breach/range/:prefix', authed((u, _e, prefix) => breachRange(app, u, prefix)), 'Pwned Passwords range for a 5-character SHA-1 prefix, relayed for the breach check')
  router.get('/api/metrics', ({ event }) => metricsRoute(app, event), 'Prometheus metrics for a scraper holding METRICS_TOKEN (counts only)')
  router.get('/api/attachments', authed((u) => attachments.attachmentUsage(app, u)), 'How much of my attachment quota is in use')
  router.put('/api/attachments/:id', authed((u, e, id) => attachments.putAttachment(app, u, e, id)), 'Store an encrypted attachment (its key stays in the sealed entry)')
  router.get('/api/attachments/:id', authed((u, _e, id) => attachments.getAttachment(app, u, id)), 'Fetch an encrypted attachment')
  router.delete('/api/attachments/:id', authed((u, _e, id) => attachments.deleteAttachment(app, u, id)), 'Delete an attachment')
  router.get('/api/notifications', authed((u) => listNotes(app, u)), 'My notifications, newest first')
  router.post('/api/notifications/read', authed((u, e) => readNotes(app, u, e)), 'Mark some or all of my notifications as read')
  router.post('/api/orgs/:org/collections/:coll/request', authedP((u, e, [o, c]) => orgs.requestAccess(app, u, e, o!, c!)), 'Ask for access to a collection')
  router.get('/api/orgs/:org/requests', authedP((u, _e, [o]) => orgs.listRequests(app, u, o!)), 'Access requests waiting (owner and admins)')
  router.delete('/api/orgs/:org/collections/:coll/request/:user', authedP((u, _e, [o, c, t]) => orgs.denyRequest(app, u, o!, c!, t!)), 'Turn down an access request')
  router.put('/api/orgs/:org/collections/:coll/items/:item/sensitive', authedP((u, e, [o, c, i]) => orgs.setSensitive(app, u, e, o!, c!, i!)), 'Mark an item sensitive: admins are told when it is opened')
  router.get('/api/prefs', authed((u) => prefs.getPrefs(app, u)), 'My sealed preferences')
  router.put('/api/prefs', authed((u, e) => prefs.putPrefs(app, u, e)), 'Replace my sealed preferences')
  router.get('/api/backups', authed((u) => backups.getBackups(app, u)), 'My backup schedule, destination, runs and copies')
  router.put('/api/backups/config', authed((u, e) => backups.putConfig(app, u, e)), 'Set my backup schedule and destination')
  router.post('/api/backups/connect/:provider', authed((u, _e, p) => backups.connect(app, u, p)), 'Start connecting Google Drive (gdrive) or OneDrive (onedrive) for my backups')
  router.get('/api/backups/oauth/callback', ({ event }) => backups.oauthCallback(app, event), 'The cloud drive\'s answer after the person allowed Vault; redirects to Settings')
  router.post('/api/backups/run', authed((u) => backups.runNow(app, u)), 'Back up now')
  router.get('/api/backups/latest', authed((u) => backups.latest(app, u)), 'The newest backup, fetched back from its destination (for a test restore)')
  router.get('/api/backups/copies/:id', authed((u, _e, id) => backups.getCopy(app, u, id)), 'Download a copy kept on the server')
  router.delete('/api/backups/copies/:id', authed((u, _e, id) => backups.deleteCopy(app, u, id)), 'Delete a copy kept on the server')
  router.get('/api/activity', authed((u) => vault.getActivity(app, u)), 'Security events from the last ninety days')

  // The operator's routes. Same sign-in as everything else; each names the
  // permission it needs, and the caller's role is re-read on every request.
  // See roles.ts and routes/admin.ts.
  // Staff routes take a staff session, or an admin API token with the
  // route's permission as a scope (phase 5): the token acts as "token:<id>"
  // with an admin's reach (never over admins or owners).
  const admined =
    (permission: Permission,
     handler: (userId: string, event: LambdaEvent, param: string, role: Role) => Promise<LambdaResponse>) => {
      const bySession = authed(async (userId, event, param) => {
        const role = await admin.guard(app, userId, permission)
        return handler(userId, event, param, role)
      })
      return Object.assign(async (ctx: { event: LambdaEvent; param: string }) => {
        if (!usesApiToken(ctx.event)) return bySession(ctx)
        const token = await authenticateToken(app, ctx.event)
        requireScope(token, permission)
        return handler(`token:${token.id}`, ctx.event, ctx.param, 'admin')
      }, { auth: 'access' as const, permission })
    }

  // The same, for admin routes with several path parameters.
  const adminedP =
    (permission: Permission,
     handler: (userId: string, event: LambdaEvent, params: string[], role: Role) => Promise<LambdaResponse>) => {
      const bySession = authedP(async (userId, event, params) => {
        const role = await admin.guard(app, userId, permission)
        return handler(userId, event, params, role)
      })
      return Object.assign(async (ctx: { event: LambdaEvent; params: string[] }) => {
        if (!usesApiToken(ctx.event)) return bySession(ctx)
        const token = await authenticateToken(app, ctx.event)
        requireScope(token, permission)
        return handler(`token:${token.id}`, ctx.event, ctx.params, 'admin')
      }, { auth: 'access' as const, permission })
    }

  // Sensitive admin actions also need a recent sign-in or the master password
  // typed again (phase 3, sudo.ts).
  const sensitive =
    (permission: Permission,
     handler: (userId: string, event: LambdaEvent, param: string, role: Role) => Promise<LambdaResponse>) =>
    // A token was granted its scope on purpose and cannot type a password.
    admined(permission, async (userId, event, param, role) => { if (!usesApiToken(event)) await requireSudo(app, event); return handler(userId, event, param, role) })

  // Admin API tokens: owners only, and making or revoking one needs the
  // master password recently. A token can never manage tokens (roles.write
  // is not a scope).
  router.get('/api/admin/tokens', admined('roles.write', () => apiTokens.listTokens(app)), 'Admin API tokens: names, scopes, expiry, last use (never the secret)')
  router.post('/api/admin/tokens', sensitive('roles.write', (u, e) => apiTokens.createToken(app, u, e)), 'Make an admin API token; it is shown once')
  router.delete('/api/admin/tokens/:id', sensitive('roles.write', (u, _e, id) => apiTokens.revokeToken(app, u, id)), 'Revoke an admin API token')
  // SCIM 2.0 provisioning (phase 5), for an admin API token with the scim scope.
  router.get('/api/scim/v2/ServiceProviderConfig', scim.scimRoute(app, () => scim.serviceProviderConfig(app)), 'SCIM: what this server supports')
  router.get('/api/scim/v2/ResourceTypes', scim.scimRoute(app, () => scim.resourceTypes(app)), 'SCIM: resource types (User)')
  router.get('/api/scim/v2/Schemas', scim.scimRoute(app, () => scim.schemas()), 'SCIM: the User schema as used here')
  router.get('/api/scim/v2/Users', scim.scimRoute(app, (t, e) => scim.listUsers(app, t, e)), 'SCIM: list users, with userName / externalId eq filters')
  router.post('/api/scim/v2/Users', scim.scimRoute(app, (t, e) => scim.createUser(app, t, e)), 'SCIM: provision a user (an emailed invitation)')
  router.get('/api/scim/v2/Users/:id', scim.scimRoute(app, (t, e, p) => scim.getUser(app, t, e, p)), 'SCIM: one user')
  router.patch('/api/scim/v2/Users/:id', scim.scimRoute(app, (t, e, p) => scim.patchUser(app, t, e, p)), 'SCIM: activate or deactivate a user')
  router.put('/api/scim/v2/Users/:id', scim.scimRoute(app, (t, e, p) => scim.putUser(app, t, e, p)), 'SCIM: replace a user (active only)')
  router.delete('/api/scim/v2/Users/:id', scim.scimRoute(app, (t, e, p) => scim.deleteUser(app, t, e, p)), 'SCIM: deprovision a user (offboard; the vault is kept)')
  router.get('/api/scim/v2/Groups', scim.scimRoute(app, () => scim.groups()), 'SCIM: groups are not provisioned (always empty)')
  router.post('/api/auth/reauth', authed((u, e) => reauth(app, u, e)), 'Confirm the master password again, for sensitive admin actions (ten minutes)')
  router.get('/api/admin/overview', admined('overview.read', (_u, e) => admin.overview(app, e)), 'Instance counts and health; ?fresh=1 counts items and sessions again')
  router.get('/api/admin/users', admined('users.read', (_u, e) => admin.listUsers(app, e)), 'Accounts on this server: searched, filtered, sorted and paged')
  router.post('/api/admin/users/bulk', sensitive('users.write', (u, e, _p, r) => admin.bulkUsers(app, u, r, e)), 'One action (disable, enable, sign out, reset two-factor) on many accounts')
  router.get('/api/admin/roles', admined('users.read', () => admin.listRoles(app)), 'Staff roles: what each may do and how many accounts hold it')
  router.get('/api/admin/users/:id', admined('users.read', (_u, _e, id) => admin.userDetail(app, id)), 'One account in full: devices, organizations, activity')
  router.put('/api/admin/users/:id/label', admined('users.write', (u, e, id, r) => admin.setLabel(app, u, r, e, id)), 'Label an account')
  router.put('/api/admin/users/:id/role', sensitive('roles.write', (u, e, id, r) => admin.setRole(app, u, r, e, id)), 'Change an account\'s staff role')
  router.put('/api/admin/users/:id/disabled', sensitive('users.write', (u, e, id, r) => admin.setDisabled(app, u, r, e, id)), 'Disable or enable an account')
  router.post('/api/admin/users/:id/offboard', sensitive('users.write', (u, _e, id, r) => admin.offboard(app, u, r, id)), 'Offboard an account: disable, sign out, remove from organizations')
  router.post('/api/admin/users/:id/revoke-sessions', admined('users.write', (u, _e, id, r) => admin.revokeSessions(app, u, r, id)), 'Sign an account out everywhere')
  router.get('/api/admin/vault-requests', admined('invites.read', () => signup.listRequests(app)), 'Requests for a vault from accounts without one')
  router.post('/api/admin/vault-requests/:id/approve', admined('invites.write', (u, _e, id) => signup.decide(app, u, id, true)), 'Approve a request for a vault; the person is emailed')
  router.post('/api/admin/vault-requests/:id/decline', admined('invites.write', (u, _e, id) => signup.decide(app, u, id, false)), 'Decline a request for a vault')
  router.post('/api/admin/users/:id/reset-account-password', sensitive('users.write', (u, _e, id, r) => admin.resetAccountPassword(app, u, r, id)), 'Clear an account\'s account password, so they set a new one after signing in with the master password')
  router.post('/api/admin/users/:id/reset-2fa', sensitive('users.write', (u, _e, id, r) => admin.resetTwoFactor(app, u, r, id)), 'Turn off an account\'s two-factor sign-in')
  router.post('/api/admin/users/:id/delete', sensitive('users.write', (u, e, id, r) => admin.deleteUser(app, u, r, e, id)), 'Delete an account and its vault')
  router.get('/api/admin/settings', admined('overview.read', () => admin.getSettingsRoute(app)), 'Registration mode and instance profile')
  router.put('/api/admin/settings', sensitive('settings.write', (u, e) => admin.putSettingsRoute(app, u, e)), 'Change the registration mode or the instance profile')
  router.get('/api/admin/invites', admined('invites.read', (_u, _e, _p, r) => admin.listInvitesRoute(app, r)), 'Open invitations')
  router.post('/api/admin/invites', admined('invites.write', (u, e, _p, r) => admin.createInviteRoute(app, u, r, e)), 'Create an invitation code')
  router.post('/api/admin/company-invites', admined('invites.write', (u, e) => admin.createCompanyInviteRoute(app, u, e)), 'Invite a company: the code lets its admin create one company (hosted)')
  router.post('/api/admin/invites/bulk', admined('invites.write', (u, e, _p, r) => admin.bulkInviteRoute(app, u, r, e)), 'Invite many people at once')
  router.post('/api/admin/invites/:id/resend', admined('invites.write', (u, e, id, r) => admin.resendInviteRoute(app, u, r, e, id)), 'Send an unused invitation again, with a fresh code')
  router.delete('/api/admin/invites/:id', admined('invites.write', (u, _e, id, r) => admin.deleteInviteRoute(app, u, r, id)), 'Withdraw an invitation')
  router.post('/api/admin/templates/preview', admined('overview.read', (_u, e) => admin.previewTemplate(app, e)), 'Preview an email template with sample details')
  router.get('/api/admin/limits', admined('overview.read', async () => admin.limitsRoute()), 'Rate limits, in words')
  router.get('/api/admin/backup', admined('overview.read', () => admin.backupStatus(app)), 'Server backup settings and the last run')
  router.post('/api/admin/backup/run', admined('settings.write', (u) => admin.requestBackup(app, u)), 'Ask the server to take a backup now')
  router.post('/api/admin/mail/test', admined('settings.write', (u, e) => admin.testMail(app, u, e)), 'Send a test email')
  router.get('/api/admin/orgs', admined('users.read', () => orgs.adminList(app)), 'Every organization, by counts (operator view)')
  router.get('/api/admin/orgs/:org', admined('users.read', (_u, _e, o) => tenants.getTenant(app, o)), 'One company: seats, domains, accounts at its domains')
  router.put('/api/admin/orgs/:org', sensitive('users.write', (u, e, o) => tenants.updateTenant(app, u, o, e)), 'Set a company\'s seat limit, or suspend or resume it (hosted)')
  router.post('/api/admin/orgs/:org/domains', admined('users.write', (u, e, o) => tenants.claimDomain(app, u, o, e)), 'Claim a domain for a company: the DNS TXT record to add')
  router.post('/api/admin/orgs/:org/domains/:domain/verify', adminedP('users.write', (u, _e, [o, d]) => tenants.verifyDomain(app, u, o!, d!)), 'Check the domain\'s DNS TXT record; verified, it is this company\'s')
  router.delete('/api/admin/orgs/:org/domains/:domain', adminedP('users.write', (u, _e, [o, d]) => tenants.releaseDomain(app, u, o!, d!)), 'Let a company\'s domain go')
  router.delete('/api/admin/orgs/:org', sensitive('users.write', (u, _e, o) => admin.deleteOrgAsOperator(app, u, o)), 'Delete an organization and everything in it (operator, audited)')
  router.get('/api/admin/update', admined('overview.read', (_u, e) => admin.updateRoute(app, e)), 'This version, and whether a newer release is out')
  router.get('/api/admin/insights', admined('overview.read', () => insights.insights(app)), 'What needs attention, and sign-ins per day')
  router.get('/api/admin/reports', admined('audit.read', () => insights.reportList()), 'The reports on offer')
  router.get('/api/admin/reports/:kind', admined('audit.read', (_u, e, kind) => insights.report(app, kind, e)), 'One report, as JSON or CSV (format=csv)')
  router.post('/api/admin/digest', admined('settings.write', (u) => insights.sendDigestNow(app, u)), 'Send the weekly summary now')
  router.get('/api/admin/audit', admined('audit.read', (_u, e) => admin.auditRoute(app, e)), 'Staff audit log, filtered and paged')
  router.get('/api/admin/audit/export', admined('audit.read', (u, e) => admin.auditExport(app, u, e)), 'Download the audit log, or what its filters match, as CSV or JSON')

  router.get('/api/admin/desk', admined('desk.read', () => desk.queue(app)), 'The service desk queue')
  router.get('/api/admin/desk/:id', admined('desk.read', (_u, _e, id) => desk.getForStaff(app, id)), 'A ticket with every message, internal notes included')
  router.post('/api/admin/desk/:id/messages', admined('desk.write', (u, e, id) => desk.replyAsStaff(app, u, e, id)), 'Reply to a ticket, or add an internal note')
  router.put('/api/admin/desk/:id', admined('desk.write', (u, e, id) => desk.updateTicket(app, u, e, id)), 'Change a ticket\'s status, priority or assignee')
  router.post('/api/admin/desk/:id/approve', admined('invites.write', (u, e, id, r) => desk.approveAccess(app, u, r, e, id)), 'Approve an access request: issue and email an invitation')
  router.post('/api/admin/desk/:id/reset-2fa', sensitive('users.write', (u, _e, id, r) => desk.resetTwoFactorFor(app, u, r, id)), 'Reset two-factor sign-in for a verified sign-in request')

  router.get('/api/admin/site', admined('site.read', () => site.getSite(app)), 'Website content, draft and versions')
  router.put('/api/admin/site/draft', admined('site.write', (u, e) => site.saveDraft(app, u, e)), 'Save a website draft')
  router.delete('/api/admin/site/draft', admined('site.write', (u) => site.discardDraft(app, u)), 'Discard the website draft')
  router.post('/api/admin/site/preview', admined('site.read', (_u, e) => site.preview(app, e)), 'Render a page from draft content')
  router.post('/api/admin/site/publish', admined('site.publish', (u, e) => site.publish(app, u, e)), 'Publish the website draft')
  router.post('/api/admin/site/rollback/:version', admined('site.publish', (u, _e, v) => site.rollback(app, u, v)), 'Restore a published website version')
  router.post('/api/admin/media', admined('site.write', (u, e) => site.uploadMedia(app, u, e)), 'Upload a website image')
  router.delete('/api/admin/media/:id', admined('site.write', (u, _e, id) => site.deleteMedia(app, u, id)), 'Delete a website image')

  return router
}

/** A request id: the one Caddy forwarded if it is plausible, otherwise new. */
function requestIdFor(event: LambdaEvent): string {
  const given = event.headers['x-request-id']
  return given && /^[A-Za-z0-9-]{8,64}$/.test(given) ? given : randomUUID()
}

/** Runs one request: routes it, turns failures into error responses, stamps
 *  the request id on the response, and (when `log` is set) writes one JSON
 *  line — no body, no query string, no address. */
export async function handleRequest(router: Router, event: LambdaEvent, opts: { log?: boolean } = {}): Promise<LambdaResponse> {
  const requestId = requestIdFor(event)
  const started = performance.now()
  let res: LambdaResponse
  try {
    res = await router.handle(event)
  } catch (err) {
    res = errorResponse(err, requestId)
  }
  res = { ...res, headers: { ...res.headers, 'x-request-id': requestId } }
  recordRequest(event.requestContext.http.method, res.statusCode, performance.now() - started)
  if (opts.log) {
    console.log(JSON.stringify({
      level: 'info', requestId, method: event.requestContext.http.method, path: event.rawPath,
      status: res.statusCode, ms: Math.round(performance.now() - started),
    }))
  }
  return res
}

export async function dispatch(app: App, event: LambdaEvent): Promise<LambdaResponse> {
  return handleRequest(buildRouter(app), event)
}
