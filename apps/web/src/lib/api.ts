// The HTTP client.
//
// Same origin as the page, so there is no base URL to configure and no CORS to
// arrange. The Content-Security-Policy restricts connect-src to 'self', which
// is what stops injected script from posting the vault somewhere else — that
// only holds while the API stays on this origin.

/** Not `Authorization`. See decisions/0004: a cross-origin form cannot set a
 *  custom header, so the token cannot be replayed by a cross-site request and
 *  the API needs no separate CSRF defence. */
const AUTH_HEADER = 'x-vault-auth'

/** How the account's master password is stretched: PBKDF2, or Argon2id
 *  since decisions/0028. The same type the crypto package uses. */
export type { KdfParams } from '@vault/crypto'
import type { KdfParams } from '@vault/crypto'

export interface Session {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

import { friendlyError } from '@vault/core'

/** The save was made from an old copy: the item changed or went away since. */
export const changedElsewhere = (err: unknown): boolean => err instanceof ApiError && err.code === 'changed_elsewhere'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfter: number | undefined
  /** Field-level problems the server reported, for a 400 on website content. */
  /** Field problems for a 400 on website content, or what a 401 offers (SecondFactorOffer). */
  details?: { path: string; message: string }[] | Record<string, unknown>

  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

/** GETs in flight, by path and token: screens that mount together and ask
 *  for the same thing (who am I, my organizations) share one request. Only
 *  while it runs; nothing is cached after. */
const inflight = new Map<string, Promise<unknown>>()

/** Asks the person to confirm their master password when a sensitive admin
 *  action needs it (reauth_required, admin console phase 3); resolves true
 *  once confirmed. Set by the screen that can show the prompt. */
let reauthHandler: (() => Promise<boolean>) | null = null
export function setReauthHandler(fn: (() => Promise<boolean>) | null): void { reauthHandler = fn }

function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; token?: string } = {},
): Promise<T> {
  if (method !== 'GET') {
    return send<T>(method, path, options).catch(async (err: unknown) => {
      // Confirmed, the same request goes again, once.
      if (err instanceof ApiError && err.code === 'reauth_required' && reauthHandler && (await reauthHandler())) return send<T>(method, path, options)
      throw err
    })
  }
  const key = `${path}\u0000${options.token ?? ''}`
  const running = inflight.get(key)
  if (running) return running as Promise<T>
  const p = send<T>(method, path, options).finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

async function send<T>(
  method: string,
  path: string,
  options: { body?: unknown; token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.token) headers[AUTH_HEADER] = `Bearer ${options.token}`

  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      // Nothing here relies on cookies, and sending them would only widen what
      // a cross-site request could do.
      credentials: 'omit',
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network', friendlyError({ status: 0, code: 'network', message: '' }))
  }

  const text = await response.text()
  let payload: Record<string, unknown> = {}
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>
    } catch {
      // Usually a proxy's error page while the server restarts.
      throw new ApiError(response.status, 'malformed', friendlyError({ status: response.status, code: 'malformed', message: '' }))
    }
  }

  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after') ?? '')
    const code = String(payload['error'] ?? 'error')
    const error = new ApiError(
      response.status,
      code,
      // Plain words and a next step (packages/core errors.ts). A server fault
      // keeps its request id, which matches the server's log.
      friendlyError({
        status: response.status, code, message: String(payload['message'] ?? ''), reading: method === 'GET',
        retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined,
        requestId: typeof payload['requestId'] === 'string' ? payload['requestId'] : undefined,
      }),
      Number.isFinite(retryAfter) ? retryAfter : undefined,
    )
    if (payload['details'] !== undefined) error.details = payload['details'] as NonNullable<ApiError['details']>
    // A wrong master password at unlock hands back the account sign-in's
    // replacement, which the app must keep (decisions/0036).
    if (typeof payload['accountToken'] === 'string') error.details = { accountToken: payload['accountToken'] }
    throw error
  }

  return payload as T
}

export interface UpdateStatus {
  enabled: boolean; current: string; latest: string | null; newer: boolean; url: string | null
  publishedAt: string | null; notes: string | null; checkedAt: string | null; error: string | null
}
export interface InstanceProfile { name: string; supportEmail: string; supportUrl: string; accent: string; logo: string }
/** Editions (decisions/0030): which features this server includes. */
export type Edition = 'personal' | 'business' | 'hosted'
export interface Features { organizations: boolean; invitations: boolean; serviceDesk: boolean; website: boolean; staffRoles: boolean; emergencyAccess: boolean }
export interface Instance extends InstanceProfile { registration: RegistrationMode; mail: boolean; firstRun: boolean; minPasswordScore: number; breachCheck: boolean; edition?: Edition; features?: Features; companiesInvited?: boolean; sso?: { name: string; required: boolean; provision: boolean } | null }
/** Server-wide rules set by an administrator (G1, G3, G7). */
export interface ShareRow {
  id: string
  /** Null while travel mode keeps a vault away. */
  labelBlob: string | null
  createdAt: string
  expiresAt: string
  maxViews: number | null
  views: number
  status: 'live' | 'used' | 'expired' | 'revoked'
}

export interface ServerPolicy {
  requireTwoFactor: boolean
  minPasswordScore: number
  maxIdleMinutes: number | null
  sessionDays: number | null
  activityDays: number
  auditDays: number
  shareLinks: boolean
  shareLinkMaxDays: number
  allowedNetworks: string[]
  /** Every sign-in needs the identity provider first (decisions/0021); owners exempt. */
  requireSso?: boolean
  /** A summary emailed to owners and admins once a week. */
  weeklyDigest?: boolean
  /** Staff must sign in with two-factor to use the admin console. */
  requireStaffTwoFactor?: boolean
}

export type TemplateKind = 'invite' | 'signIn' | 'verify' | 'vaultApproved' | 'accountReset'
export type Templates = Partial<Record<TemplateKind, { subject: string; message: string }>>
export interface BackupStatus {
  enabled: boolean
  passphraseSet: boolean
  intervalHours: number
  keep: number
  destinations: { kind: 'directory' | 's3'; where: string }[]
  last: { at: string; object: string; bytes: number } | null
  requestedAt: string | null
}

export type BackupFrequency = 'off' | 'daily' | 'weekly' | 'monthly'
export interface BackupSchedule { frequency: BackupFrequency; hour: number; weekday: number; tzOffsetMinutes: number; keep: number }
export type BackupDestination =
  | { type: 'server' }
  | { type: 's3'; endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; hasSecret: true }
  | { type: 'webdav'; url: string; username: string; hasSecret: true }
  | { type: CloudDrive; account: string; hasSecret: true }
/** Google Drive and OneDrive (decisions/0024). */
export type CloudDrive = 'gdrive' | 'onedrive'
export type BackupDestinationInput =
  | { type: 'server' }
  | { type: 's3'; endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; secretKey?: string }
  | { type: 'webdav'; url: string; username: string; password?: string }
  | { type: CloudDrive }
export interface BackupRun { id: string; at: string; ok: boolean; destination: string; name: string; bytes: number; entries: number; reason: 'scheduled' | 'manual'; error?: string }
export interface BackupState {
  schedule: BackupSchedule
  destination: BackupDestination
  nextRunAt: string | null
  runs: BackupRun[]
  copies: { id: string; name: string; at: string; bytes: number }[]
  remoteAllowed: boolean
  serverKeepMax: number
  /** Which cloud drives the operator registered (decisions/0024). */
  cloud?: Record<CloudDrive, boolean>
  /** Travel mode is keeping a vault away: copies cannot be fetched here. */
  away?: boolean
}

/** Travel mode: on or off, and the vaults safe for travel ('personal' for Personal). */
export interface TravelState { on: boolean; safe: string[] }

export const api = {
  health: () => request<{ status: string }>('GET', '/api/health'),

  /** Confirms the master password again for sensitive admin actions (ten minutes). */
  reauth: (token: string, authKey: string) => send<{ until: string }>('POST', '/api/auth/reauth', { token, body: { authKey } }),

  /** The salt to derive with. An address with no account gets a decoy, so this
   *  answer does not reveal whether one exists. */
  prelogin: (email: string) =>
    request<{ kdf: KdfParams }>('POST', '/api/auth/prelogin', { body: { email } }),

  register: (body: {
    email: string
    authKey: string
    recoveryAuthKey: string
    kdf: KdfParams
    wrappedVaultKey: string
    wrappedVaultKeyForRecovery: string
    inviteCode?: string
    /** A provisioning ticket from single sign-on (decisions/0021). */
    ssoTicket?: string
    /** An account made first, creating its vault (decisions/0037). */
    accountToken?: string
    identity?: Identity
    /** The account password (decisions/0036). */
    account?: Record<string, unknown>
    masterCheck?: string
  }) => request<Session & { userId: string; accountToken?: string }>('POST', '/api/auth/register', { body }),

  /** Signing in in two steps (decisions/0036): the account, then the vault. */
  account: {
    prelogin: (email: string) => request<{ account: { salt: string; m: number; t: number; p: number } }>('POST', '/api/auth/account/prelogin', { body: { email } }),
    /** No proof with a single sign-on ticket: the provider did the account step. */
    login: (email: string, accountProof: string | undefined, second?: SecondFactor, ssoTicket?: string) =>
      request<{ accountToken: string; kdf: KdfParams | null; vault?: boolean }>('POST', '/api/auth/account/login', { body: { email, ...(accountProof ? { accountProof } : {}), ...second, ...(ssoTicket ? { ssoTicket } : {}) } }),
    session: (accountToken: string) => request<{ kdf: KdfParams | null; vault?: boolean }>('POST', '/api/auth/account/session', { body: { accountToken } }),
    unlock: (accountToken: string, authKey: string) =>
      request<Session & { accountToken: string; wrappedVaultKey: string; kdf: KdfParams }>('POST', '/api/auth/unlock', { body: { accountToken, authKey } }),
    signOut: (accountToken: string) => request<{ ok: true }>('POST', '/api/auth/account/signout', { body: { accountToken } }),
    /** An account first, a vault later (decisions/0037). */
    signup: (email: string) => request<{ ok: true }>('POST', '/api/auth/account/signup', { body: { email } }),
    verify: (email: string, code: string, account: object) =>
      request<{ accountToken: string; vault: false; approved: boolean; requested: boolean; registration: RegistrationMode }>('POST', '/api/auth/account/signup/verify', { body: { email, code, account } }),
    vaultStatus: (accountToken: string) =>
      request<{ vault: boolean; approved: boolean; requested: boolean; declined?: boolean; registration: RegistrationMode }>('POST', '/api/auth/vault/status', { body: { accountToken } }),
    requestVault: (accountToken: string, note: string) => request<{ ok: true }>('POST', '/api/auth/vault/request', { body: { accountToken, note } }),
    forgot: (email: string) => request<{ ok: true; mail: boolean }>('POST', '/api/auth/account/forgot', { body: { email } }),
    reset: (email: string, code: string, body: { account: object; masterCheck?: string }) =>
      request<{ ok: true }>('POST', '/api/auth/account/reset', { body: { email, code, ...body } }),
    setPassword: (token: string, body: { account: object; masterCheck?: string; currentAccountProof?: string }) =>
      request<{ accountToken: string }>('PUT', '/api/auth/account/password', { token, body }),
  },

  /** Which account a single sign-on ticket is for (decisions/0021). */
  ssoTicket: (ticket: string) =>
    request<{ email: string; exists: boolean; kdf?: KdfParams }>('POST', '/api/auth/sso/ticket', { body: { ticket } }),

  /** Enrol an identity key pair on an account that has none (decisions/0009). */
  setSigningKey: (token: string, body: { signingPublicKey: string; wrappedSigningKey: string }) =>
    request<{ ok: true }>('POST', '/api/auth/identity/signing', { token, body }),
  setIdentity: (token: string, identity: Identity) =>
    request<{ ok: true }>('PUT', '/api/keys/identity', { token, body: identity }),

  /** `second` is the two-factor code, when the server has asked for one
   *  (ApiError code 'two_factor_required'). */
  login: (email: string, authKey: string, second?: SecondFactor, ssoTicket?: string) =>
    request<Session & { wrappedVaultKey: string; kdf: KdfParams; needsAccountPassword?: boolean }>(
      'POST', '/api/auth/login', { body: { email, authKey, ...second, ...(ssoTicket ? { ssoTicket } : {}) } },
    ),

  recoveryLogin: (email: string, recoveryAuthKey: string, second?: SecondFactor, ssoTicket?: string) =>
    request<Session & { wrappedVaultKeyForRecovery: string; kdf?: KdfParams }>(
      'POST', '/api/auth/recovery-login', { body: { email, recoveryAuthKey, ...second, ...(ssoTicket ? { ssoTicket } : {}) } },
    ),

  // Unlock with a passkey (decisions/0034).
  passkeyLogin: {
    options: () => request<{ options: Record<string, unknown> }>('POST', '/api/auth/passkey-login/options', { body: {} }),
    finish: (response: Record<string, unknown>, ssoTicket?: string) =>
      request<Session & { credentialId: string; wrappedVaultKey: string; sealedEmail: string; kdf: KdfParams }>('POST', '/api/auth/passkey-login', { body: { response, ...(ssoTicket ? { ssoTicket } : {}) } }),
  },
  passkeys: {
    options: (token: string, currentAuthKey: string) =>
      request<{ options: Record<string, unknown> }>('POST', '/api/auth/passkeys/options', { token, body: { currentAuthKey } }),
    add: (token: string, name: string, response: Record<string, unknown>, wrapping: { wrappedVaultKey: string; sealedEmail: string }) =>
      request<{ id: string; name: string }>('POST', '/api/auth/passkeys', { token, body: { name, response, ...wrapping } }),
    remove: (token: string, id: string) =>
      request<{ ok: true }>('DELETE', `/api/auth/passkeys/${encodeURIComponent(id)}`, { token }),
  },

  twoFactor: {
    setup: (token: string, currentAuthKey: string) =>
      request<{ secret: string }>('POST', '/api/auth/2fa/setup', { token, body: { currentAuthKey } }),
    enable: (token: string, code: string) =>
      request<{ recoveryCodes: string[] }>('POST', '/api/auth/2fa/enable', { token, body: { code } }),
    disable: (token: string, currentAuthKey: string, second?: SecondFactor) =>
      request<{ ok: true }>('POST', '/api/auth/2fa/disable', { token, body: { currentAuthKey, ...second } }),
    recoveryCodes: (token: string, currentAuthKey: string, second?: SecondFactor) =>
      request<{ recoveryCodes: string[] }>('POST', '/api/auth/2fa/recovery-codes', { token, body: { currentAuthKey, ...second } }),
    keyOptions: (token: string, currentAuthKey: string) =>
      request<{ options: Record<string, unknown> }>('POST', '/api/auth/2fa/webauthn/options', { token, body: { currentAuthKey } }),
    addKey: (token: string, name: string, response: Record<string, unknown>) =>
      request<{ id: string; name: string; recoveryCodes?: string[] }>('POST', '/api/auth/2fa/webauthn', { token, body: { name, response } }),
    removeKey: (token: string, id: string, currentAuthKey: string, second?: SecondFactor) =>
      request<{ ok: true }>('POST', `/api/auth/2fa/webauthn/${encodeURIComponent(id)}/remove`, { token, body: { currentAuthKey, ...second } }),
  },

  refresh: (refreshToken: string) =>
    request<Session>('POST', '/api/auth/refresh', { body: { refreshToken } }),

  /** Revokes every session on the account, this one included. */
  logoutEverywhere: (token: string) =>
    request<{ ok: true }>('POST', '/api/auth/logout', { token, body: { all: true } }),

  /** A new master password. Proved by the current one, or — after signing in
   *  with the recovery key — by the recovery key. Signs out every other
   *  session and returns a fresh one. */
  changePassword: (token: string, body: {
    currentAuthKey?: string
    recoveryAuthKey?: string
    newAuthKey: string
    kdf: KdfParams
    /** Labels a re-derivation that keeps the password (decisions/0028). */
    purpose?: 'upgrade-kdf'
    wrappedVaultKey: string
  }) => request<Session>('POST', '/api/auth/change-password', { token, body }),

  /** A replacement recovery key; the old one stops working. */
  rotateRecovery: (token: string, body: {
    currentAuthKey: string
    recoveryAuthKey: string
    wrappedVaultKeyForRecovery: string
  }) => request<{ ok: true }>('POST', '/api/auth/recovery/rotate', { token, body }),

  logout: (token: string, refreshToken: string) =>
    request<{ ok: true }>('POST', '/api/auth/logout', { token, body: { refreshToken } }),

  /** Self-reported strength (0–4) of the master password, for organization policies. */
  passwordScore: (token: string, score: number) => request<{ ok: true }>('PUT', '/api/auth/password-score', { token, body: { score } }),
  me: (token: string) =>
    request<{ userId: string; canCreateCompany?: boolean; kdf: KdfParams; wrappedVaultKey: string; createdAt: string; isAdmin: boolean; role: Role; permissions: Permission[]; identity: Identity | null; twoFactor: { enabled: boolean; totp: boolean; recoveryCodesLeft: number; keys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[] }; passkeys?: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[]; account?: { set: boolean; setAt?: string }; policy: Pick<ServerPolicy, 'requireTwoFactor' | 'minPasswordScore' | 'maxIdleMinutes' | 'shareLinks' | 'shareLinkMaxDays'>; policyGap: string | null }>(
      'GET', '/api/auth/me', { token },
    ),

  vault: (token: string) =>
    request<{
      entries: { id: string; blob: string; createdAt: string; updatedAt: string; vaultId?: string }[]
      folders: { id: string; blob: string; createdAt: string; updatedAt: string }[]
      vaults?: { id: string; key: string; blob: string; createdAt: string; updatedAt: string }[]
      travel?: TravelState
    }>('GET', '/api/vault', { token }),

  travel: (token: string) => request<TravelState>('GET', '/api/vault/travel', { token }),
  setTravel: (token: string, body: { on?: boolean; safe?: string[] }) => request<TravelState>('PUT', '/api/vault/travel', { token, body }),

  /** `vaultId` names the vault that sealed it; none is Personal. */
  /** `base` is the updatedAt of the version the change was made from: if the
   *  item has changed since, the server refuses (code changed_elsewhere). */
  putEntry: (token: string, id: string, blob: string, vaultId?: string | null, base?: string) =>
    request<{ id: string }>('PUT', `/api/vault/entries/${encodeURIComponent(id)}`, {
      token, body: { blob, ...(vaultId ? { vaultId } : {}), ...(base ? { base } : {}) },
    }),

  moveEntry: (token: string, id: string, body: { blob: string; vaultId: string | null; history: { at: string; blob: string }[]; base?: string }) =>
    request<{ id: string }>('POST', `/api/vault/entries/${encodeURIComponent(id)}/move`, { token, body }),

  putVault: (token: string, id: string, body: { key: string; blob: string }) =>
    request<{ id: string }>('PUT', `/api/vault/vaults/${encodeURIComponent(id)}`, { token, body }),

  deleteVault: (token: string, id: string) =>
    request<{ ok: true }>('DELETE', `/api/vault/vaults/${encodeURIComponent(id)}`, { token }),

  deleteEntry: (token: string, id: string) =>
    request<{ ok: true }>('DELETE', `/api/vault/entries/${encodeURIComponent(id)}`, { token }),

  putFolder: (token: string, id: string, blob: string) =>
    request<{ id: string }>('PUT', `/api/vault/folders/${encodeURIComponent(id)}`, { token, body: { blob } }),

  deleteFolder: (token: string, id: string) =>
    request<{ ok: true }>('DELETE', `/api/vault/folders/${encodeURIComponent(id)}`, { token }),

  desk: {
    /** No account needed: ask for access, or for help signing in. */
    request: (body: { kind: 'access' | 'signin'; name: string; email: string; message: string }) =>
      request<{ number: number }>('POST', '/api/desk/requests', { body }),
    mine: (token: string) => request<{ tickets: Ticket[] }>('GET', '/api/desk/tickets', { token }),
    create: (token: string, body: { subject: string; category: string; message: string; email?: string }) =>
      request<{ ticket: Ticket }>('POST', '/api/desk/tickets', { token, body }),
    get: (token: string, id: string) =>
      request<{ ticket: Ticket; messages: TicketMessage[] }>('GET', `/api/desk/tickets/${encodeURIComponent(id)}`, { token }),
    reply: (token: string, id: string, body: string) =>
      request<{ ticket: Ticket }>('POST', `/api/desk/tickets/${encodeURIComponent(id)}/messages`, { token, body: { body } }),
    close: (token: string, id: string) =>
      request<{ ticket: Ticket }>('POST', `/api/desk/tickets/${encodeURIComponent(id)}/close`, { token }),
  },

  emergency: {
    mine: (token: string) => request<{ grants: EmergencyGrant[] }>('GET', '/api/emergency', { token }),
    create: (token: string, body: { email: string; label: string; fromName: string; waitDays: number }) => request<{ id: string }>('POST', '/api/emergency', { token, body }),
    trusted: (token: string) => request<{ invitations: { id: string; fromName: string; waitDays: number }[]; grants: EmergencyTrust[] }>('GET', '/api/emergency/trusted', { token }),
    accept: (token: string, id: string) => request<{ ok: true }>('POST', `/api/emergency/${id}/accept`, { token }),
    /** Says no to an invitation, or stops being someone's contact. */
    decline: (token: string, id: string) => request<{ ok: true }>('POST', `/api/emergency/${id}/decline`, { token }),
    attachment: (token: string, id: string, fileId: string) => request<{ blob: string }>('GET', `/api/emergency/${id}/attachments/${encodeURIComponent(fileId)}`, { token }),
    confirm: (token: string, id: string, keyBlob: string) => request<{ ok: true }>('POST', `/api/emergency/${id}/confirm`, { token, body: { keyBlob } }),
    request: (token: string, id: string) => request<{ ok: true; opensAt: string }>('POST', `/api/emergency/${id}/request`, { token }),
    approve: (token: string, id: string) => request<{ ok: true }>('POST', `/api/emergency/${id}/approve`, { token }),
    reject: (token: string, id: string) => request<{ ok: true }>('POST', `/api/emergency/${id}/reject`, { token }),
    revoke: (token: string, id: string) => request<{ ok: true }>('DELETE', `/api/emergency/${id}`, { token }),
    vault: (token: string, id: string) => request<{ keyBlob: string; entries: { id: string; blob: string; vaultId?: string }[]; folders: { id: string; blob: string }[]; vaults?: { id: string; key: string; blob: string }[] }>('GET', `/api/emergency/${id}/vault`, { token }),
  },

  orgs: {
    list: (token: string) => request<{ orgs: OrgRow[] }>('GET', '/api/orgs', { token }),
    create: (token: string, body: { id: string; hint: string; label: string; nameBlob: string; orgKeyBlob: string; kind?: 'team' | 'direct' }) =>
      request<{ id: string }>('POST', '/api/orgs', { token, body }),
    remove: (token: string, org: string) => request<{ ok: true }>('DELETE', `/api/orgs/${org}`, { token }),
    invitations: (token: string) => request<{ invitations: OrgInvitation[] }>('GET', '/api/orgs/invitations', { token }),
    accept: (token: string, org: string) => request<{ ok: true }>('POST', `/api/orgs/${org}/accept`, { token }),
    decline: (token: string, org: string) => request<{ ok: true }>('POST', `/api/orgs/${org}/decline`, { token }),
    members: (token: string, org: string) => request<{ members: OrgMember[]; pending: OrgPending[] }>('GET', `/api/orgs/${org}/members`, { token }),
    /** `withSignup`: in a business Vault, an address with no account also gets a
     *  sign-up code (decisions/0032). */
    invite: (token: string, org: string, email: string, label: string, role: 'member' | 'admin' | 'guest', groups: string[] = [], withSignup = false, until?: string) =>
      request<{ ok: true; signup?: { code: string; emailed: boolean; expiresAt: string }; warning?: string }>('POST', `/api/orgs/${org}/invites`, { token, body: { email, label, role, ...(groups.length ? { groups } : {}), ...(withSignup ? { withSignup } : {}), ...(until ? { until } : {}) } }),
    /** Add to company: an existing account, by id, for an admin who sees accounts. */
    inviteAccount: (token: string, org: string, userId: string, groups: string[] = []) =>
      request<{ ok: true }>('POST', `/api/orgs/${org}/invites`, { token, body: { userId, ...(groups.length ? { groups } : {}) } }),
    stale: (token: string, org: string) => request<{ items: { collectionId: string; itemId: string; since: string; who: string }[] }>('GET', `/api/orgs/${org}/stale`, { token }),
    withdraw: (token: string, org: string, id: string) => request<{ ok: true }>('DELETE', `/api/orgs/${org}/invites/${encodeURIComponent(id)}`, { token }),
    confirm: (token: string, org: string, user: string, orgKeyBlob: string) =>
      request<{ ok: true }>('POST', `/api/orgs/${org}/members/${user}/confirm`, { token, body: { orgKeyBlob } }),
    setRole: (token: string, org: string, user: string, role: 'admin' | 'member') =>
      request<{ ok: true }>('PUT', `/api/orgs/${org}/members/${user}`, { token, body: { role } }),
    removeMember: (token: string, org: string, user: string) =>
      request<{ ok: true; rotationNeeded: string[]; passwordsToChange: number }>('DELETE', `/api/orgs/${org}/members/${user}`, { token }),
    collections: (token: string, org: string) => request<{ collections: CollectionRow[] }>('GET', `/api/orgs/${org}/collections`, { token }),
    createCollection: (token: string, org: string, body: { id: string; nameBlob: string; keyBlob: string; recoveryBlob?: string; signature?: string }) =>
      request<{ id: string }>('POST', `/api/orgs/${org}/collections`, { token, body }),
    deleteCollection: (token: string, org: string, coll: string) => request<{ ok: true }>('DELETE', `/api/orgs/${org}/collections/${coll}`, { token }),
    renameCollection: (token: string, org: string, coll: string, nameBlob: string) => request<{ ok: true }>('PUT', `/api/orgs/${org}/collections/${coll}`, { token, body: { nameBlob } }),
    setPolicies: (token: string, org: string, policies: OrgPolicies) => request<{ policies: OrgPolicies }>('PUT', `/api/orgs/${org}/policies`, { token, body: policies }),
    report: (token: string, org: string, action: 'view' | 'reveal' | 'copy' | 'fill', collectionId: string, itemId: string) =>
      request<{ ok: true }>('POST', `/api/orgs/${org}/events`, { token, body: { action, collectionId, itemId } }),
    events: (token: string, org: string) =>
      request<{ events: { at: string; actor: string; action: string; collectionId: string | null; itemId: string | null; target: string | null; groupId?: string | null; reported: boolean }[] }>('GET', `/api/orgs/${org}/events`, { token }),
    groups: (token: string, org: string) => request<{ groups: GroupRow[] }>('GET', `/api/orgs/${org}/groups`, { token }),
    createGroup: (token: string, org: string, id: string, nameBlob: string) => request<{ id: string }>('POST', `/api/orgs/${org}/groups`, { token, body: { id, nameBlob } }),
    deleteGroup: (token: string, org: string, group: string) => request<{ ok: true; rotationNeeded: string[] }>('DELETE', `/api/orgs/${org}/groups/${group}`, { token }),
    addToGroup: (token: string, org: string, group: string, user: string) =>
      request<{ ok: true; collections: { collectionId: string; permission: SharePermission; hidePasswords: boolean; set?: string }[] }>('PUT', `/api/orgs/${org}/groups/${group}/members/${user}`, { token }),
    removeFromGroup: (token: string, org: string, group: string, user: string) =>
      request<{ ok: true; rotationNeeded: string[] }>('DELETE', `/api/orgs/${org}/groups/${group}/members/${user}`, { token }),
    grantGroup: (token: string, org: string, coll: string, group: string, body: { set: string; grants: { userId: string; keyBlob: string; signature?: string }[] }) =>
      request<{ ok: true; granted: number }>('PUT', `/api/orgs/${org}/collections/${coll}/groups/${group}`, { token, body }),
    revokeGroup: (token: string, org: string, coll: string, group: string) =>
      request<{ ok: true; rotationNeeded: string[] }>('DELETE', `/api/orgs/${org}/collections/${coll}/groups/${group}`, { token }),
    rotate: (token: string, org: string, coll: string, body: { keyVersion: number; grants: { userId: string; keyBlob: string; signature?: string }[]; items: { id: string; blob: string }[]; drop?: string[]; recoveryBlob?: string }) =>
      request<{ keyVersion: number }>('POST', `/api/orgs/${org}/collections/${coll}/rotate`, { token, body }),
    access: (token: string, org: string, coll: string) =>
      request<{ access: { userId: string; permission: SharePermission; hidePasswords: boolean; set: string; keyVersion: number; viaGroup?: string | null; until?: string }[] }>('GET', `/api/orgs/${org}/collections/${coll}/access`, { token }),
    /** `set`: a permission set (2b); the older permission + hidePasswords still work. */
    grant: (token: string, org: string, coll: string, user: string, body: ({ set: string } | { permission: SharePermission; hidePasswords: boolean }) & { keyBlob?: string; keyVersion?: number; viaGroup?: string; hours?: number; signature?: string }) =>
      request<{ ok: true }>('PUT', `/api/orgs/${org}/collections/${coll}/access/${user}`, { token, body }),
    permissionSets: (token: string, org: string) => request<{ sets: PermissionSet[] }>('GET', `/api/orgs/${org}/permission-sets`, { token }),
    putPermissionSet: (token: string, org: string, set: Omit<PermissionSet, 'builtin'>) =>
      request<{ set: PermissionSet }>('PUT', `/api/orgs/${org}/permission-sets/${set.id}`, { token, body: { name: set.name, level: set.level, reveal: set.reveal, fill: set.fill, export: set.export } }),
    deletePermissionSet: (token: string, org: string, id: string) => request<{ ok: true }>('DELETE', `/api/orgs/${org}/permission-sets/${id}`, { token }),
    revoke: (token: string, org: string, coll: string, user: string) =>
      request<{ ok: true; rotationNeeded: boolean; viaGroup?: string }>('DELETE', `/api/orgs/${org}/collections/${coll}/access/${user}`, { token }),
    items: (token: string, org: string, coll: string) =>
      request<{ items: { id: string; blob: string; keyVersion: number; updatedAt: string; sensitive?: boolean }[] }>('GET', `/api/orgs/${org}/collections/${coll}/items`, { token }),
    setSensitive: (token: string, org: string, coll: string, item: string, sensitive: boolean) =>
      request<{ sensitive: boolean }>('PUT', `/api/orgs/${org}/collections/${coll}/items/${item}/sensitive`, { token, body: { sensitive } }),
    getTrust: (token: string, org: string) => request<{ blob: string | null }>('GET', `/api/orgs/${org}/trust`, { token }),
    putTrust: (token: string, org: string, blob: string) => request<{ ok: true }>('PUT', `/api/orgs/${org}/trust`, { token, body: { blob } }),
    reconfirm: (token: string, org: string, user: string) => request<{ ok: true }>('POST', `/api/orgs/${org}/members/${user}/reconfirm`, { token }),
    endorse: (token: string, org: string, user: string, endorsement: string) => request<{ ok: true }>('POST', `/api/orgs/${org}/members/${user}/endorse`, { token, body: { endorsement } }),
    setRecovery: (token: string, org: string, body: { publicKey: string; escrow: string; verifier: string; orgKeyRecovery: string; collections: { id: string; recoveryBlob: string }[] }) =>
      request<{ ok: true }>('PUT', `/api/orgs/${org}/recovery`, { token, body }),
    getRecovery: (token: string, org: string) =>
      request<{ publicKey: string; escrow: string; orgKeyRecovery: string; createdAt: string; collections: { id: string; keyVersion: number; recoveryBlob: string | null }[] }>('GET', `/api/orgs/${org}/recovery`, { token }),
    recover: (token: string, org: string, body: { auth: string; orgKeyBlob: string; grants: { collectionId: string; keyVersion: number; keyBlob: string; signature?: string }[] }) =>
      request<{ ok: true; restored: number }>('POST', `/api/orgs/${org}/recover`, { token, body }),
    setCollectionRecovery: (token: string, org: string, coll: string, keyVersion: number, recoveryBlob: string) =>
      request<{ ok: true }>('PUT', `/api/orgs/${org}/collections/${coll}/recovery-blob`, { token, body: { keyVersion, recoveryBlob } }),
    requestAccess: (token: string, org: string, coll: string, reason: string) => request<{ ok: true }>('POST', `/api/orgs/${org}/collections/${coll}/request`, { token, body: { reason } }),
    requests: (token: string, org: string) => request<{ requests: { collectionId: string; userId: string; label: string; reason: string; at: string }[] }>('GET', `/api/orgs/${org}/requests`, { token }),
    denyRequest: (token: string, org: string, coll: string, user: string) => request<{ ok: true }>('DELETE', `/api/orgs/${org}/collections/${coll}/request/${user}`, { token }),
    putItem: (token: string, org: string, coll: string, item: string, blob: string, keyVersion: number, passwordChanged = false, base?: string) =>
      request<{ id: string }>('PUT', `/api/orgs/${org}/collections/${coll}/items/${item}`, { token, body: { blob, keyVersion, ...(passwordChanged ? { passwordChanged } : {}), ...(base ? { base } : {}) } }),
    deleteItem: (token: string, org: string, coll: string, item: string) =>
      request<{ ok: true }>('DELETE', `/api/orgs/${org}/collections/${coll}/items/${item}`, { token }),
  },

  sessions: (token: string) => request<{ sessions: DeviceSession[] }>('GET', '/api/sessions', { token }),
  renameSession: (token: string, id: string, name: string) =>
    request<{ ok: true }>('PUT', `/api/sessions/${encodeURIComponent(id)}/name`, { token, body: { name } }),
  revokeSession: (token: string, id: string) =>
    request<{ ok: true }>('DELETE', `/api/sessions/${encodeURIComponent(id)}`, { token }),
  deleteAccount: (token: string, body: { currentAuthKey: string; confirm: 'DELETE' } & Partial<SecondFactor>) =>
    request<{ ok: true }>('POST', '/api/account/delete', { token, body }),
  /** What anyone may know about this server before signing in. */
  instance: () => request<Instance>('GET', '/api/instance'),
  shares: {
    create: (token: string, body: { id: string; blob: string; labelBlob: string; expiresIn: number; maxViews: number | null }) =>
      request<{ id: string; expiresAt: string; maxViews: number | null }>('POST', '/api/shares', { token, body }),
    list: (token: string) => request<{ shares: ShareRow[] }>('GET', '/api/shares', { token }),
    revoke: (token: string, id: string) => request<{ ok: true }>('DELETE', `/api/shares/${encodeURIComponent(id)}`, { token }),
    open: (id: string) => request<{ blob: string; expiresAt: string; viewsLeft: number | null }>('POST', `/api/shares/${encodeURIComponent(id)}/open`, {}),
  },
  alerts: (token: string) => request<{ signIn: boolean; available: boolean }>('GET', '/api/account/alerts', { token }),
  setAlerts: (token: string, signIn: boolean) => request<{ signIn: boolean }>('PUT', '/api/account/alerts', { token, body: { signIn } }),
  attachments: {
    usage: (token: string) => request<{ used: number; count: number; quota: number }>('GET', '/api/attachments', { token }),
    put: (token: string, id: string, blob: string) => request<{ id: string; bytes: number; used: number; quota: number }>('PUT', `/api/attachments/${id}`, { token, body: { blob } }),
    get: (token: string, id: string) => request<{ blob: string }>('GET', `/api/attachments/${id}`, { token }),
    remove: (token: string, id: string) => request<{ ok: true }>('DELETE', `/api/attachments/${id}`, { token }),
  },
  notifications: (token: string) => request<{ notes: Note[]; unread: number }>('GET', '/api/notifications', { token }),
  readNotifications: (token: string, ids: string[] | 'all') => request<{ notes: Note[]; unread: number }>('POST', '/api/notifications/read', { token, body: ids === 'all' ? { all: true } : { ids } }),
  breachRange: (token: string, prefix: string) => request<{ range: string }>('GET', `/api/breach/range/${prefix}`, { token }),
  prefs: (token: string) => request<{ blob: string | null; updatedAt?: string }>('GET', '/api/prefs', { token }),
  /** base: the updatedAt that was read ('' for none); refused with 409 if they were saved again since. */
  putPrefs: (token: string, blob: string, base?: string) => request<{ updatedAt: string }>('PUT', '/api/prefs', { token, body: { blob, ...(base !== undefined ? { base } : {}) } }),
  backups: {
    get: (token: string) => request<BackupState>('GET', '/api/backups', { token }),
    save: (token: string, body: { schedule: BackupSchedule; destination: BackupDestinationInput }) =>
      request<{ nextRunAt: string | null }>('PUT', '/api/backups/config', { token, body }),
    run: (token: string) => request<{ run: BackupRun }>('POST', '/api/backups/run', { token }),
    /** The provider's consent page, to send the browser to. */
    connect: (token: string, provider: CloudDrive) => request<{ url: string }>('POST', `/api/backups/connect/${provider}`, { token }),
    latest: (token: string) => request<{ name: string; body: string }>('GET', '/api/backups/latest', { token }),
    copy: (token: string, id: string) => request<{ name: string; body: string }>('GET', `/api/backups/copies/${encodeURIComponent(id)}`, { token }),
    deleteCopy: (token: string, id: string) => request<{ ok: true }>('DELETE', `/api/backups/copies/${encodeURIComponent(id)}`, { token }),
  },
  activity: (token: string) =>
    request<{ events: { kind: string; at: string; ip: string; device: string }[] }>('GET', '/api/activity', { token }),

  /** Previous versions of an entry, newest first, each sealed for history. */
  history: (token: string, id: string) =>
    request<{ versions: { at: string; blob: string }[] }>('GET', `/api/vault/history/${encodeURIComponent(id)}`, { token }),

  /** Creates many sealed items at once; never overwrites. At most 100
   *  entries and 50 folders per call. */
  importBulk: (token: string, body: { folders: { id: string; blob: string }[]; entries: { id: string; blob: string }[]; vaultId?: string }) =>
    request<{ folders: number; entries: number }>('POST', '/api/vault/import', { token, body }),

  addHistory: (token: string, id: string, blob: string, base?: string) =>
    request<{ at: string }>('POST', `/api/vault/history/${encodeURIComponent(id)}`, { token, body: { blob, ...(base ? { base } : {}) } }),

  admin: {
    /** `fresh` counts items and sessions again, rather than the last few minutes' count. */
    overview: (token: string, fresh = false) => request<AdminOverview>('GET', `/api/admin/overview${fresh ? '?fresh=1' : ''}`, { token }),
    /** One page of accounts, searched, filtered and sorted on the server. */
    /** Each staff role, its permissions (the server's table) and how many hold it. */
    roles: (token: string) => request<{ permissions: Permission[]; roles: { role: Role; permissions: Permission[]; count: number; grantable: boolean }[] }>('GET', '/api/admin/roles', { token }),
    users: (token: string, query: AdminUserQuery = {}) =>
      request<AdminUserPage>('GET', `/api/admin/users${qs(query)}`, { token }),
    /** Every account, a page at a time (for screens that match members to accounts). */
    allUsers: async (token: string) => {
      const out: AdminUser[] = []
      for (let offset = 0; ; offset += 200) {
        const page = await request<AdminUserPage>('GET', `/api/admin/users${qs({ limit: 200, offset })}`, { token })
        out.push(...page.users)
        if (out.length >= page.total || page.users.length === 0) return { users: out }
      }
    },
    user: (token: string, id: string) => request<AdminUserDetail>('GET', `/api/admin/users/${encodeURIComponent(id)}`, { token }),
    bulkUsers: (token: string, action: 'disable' | 'enable' | 'signout' | 'reset-2fa', ids: string[]) =>
      request<{ results: { id: string; ok: boolean; error?: string }[]; done: number }>('POST', '/api/admin/users/bulk', { token, body: { action, ids } }),
    setLabel: (token: string, id: string, label: string) =>
      request<{ ok: true }>('PUT', `/api/admin/users/${encodeURIComponent(id)}/label`, { token, body: { label } }),
    setRole: (token: string, id: string, role: Role) =>
      request<{ ok: true }>('PUT', `/api/admin/users/${encodeURIComponent(id)}/role`, { token, body: { role } }),
    vaultRequests: (token: string) => request<{ requests: { userId: string; email: string; note: string; requestedAt: string; createdAt: string }[] }>('GET', '/api/admin/vault-requests', { token }),
    decideVaultRequest: (token: string, id: string, approve: boolean) =>
      request<{ ok: true }>('POST', `/api/admin/vault-requests/${encodeURIComponent(id)}/${approve ? 'approve' : 'decline'}`, { token }),
    resetAccountPassword: (token: string, id: string) =>
      request<{ ok: true }>('POST', `/api/admin/users/${encodeURIComponent(id)}/reset-account-password`, { token }),
    resetTwoFactor: (token: string, id: string) =>
      request<{ ok: true }>('POST', `/api/admin/users/${encodeURIComponent(id)}/reset-2fa`, { token }),
    setDisabled: (token: string, id: string, disabled: boolean) =>
      request<{ ok: true }>('PUT', `/api/admin/users/${encodeURIComponent(id)}/disabled`, { token, body: { disabled } }),
    offboard: (token: string, id: string) => request<{ ok: true }>('POST', `/api/admin/users/${encodeURIComponent(id)}/offboard`, { token }),
    resendInvite: (token: string, id: string, email: string, days = 7) =>
      request<{ code: string; emailed: boolean; invite: { id: string; label: string; expiresAt: string; role: Role }; warning?: string }>('POST', `/api/admin/invites/${encodeURIComponent(id)}/resend`, { token, body: { email, days } }),
    revokeSessions: (token: string, id: string) =>
      request<{ ok: true }>('POST', `/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`, { token }),
    deleteUser: (token: string, id: string) =>
      request<{ ok: true }>('POST', `/api/admin/users/${encodeURIComponent(id)}/delete`, { token, body: { confirm: id } }),
    settings: (token: string) =>
      request<{ registration: RegistrationMode; profile: InstanceProfile; policy: ServerPolicy; templates: Templates; updatedAt?: string; registrationForcedOpen: boolean }>('GET', '/api/admin/settings', { token }),
    // Settings: only what is sent changes, so two administrators do not undo each other.
    setTemplates: (token: string, templates: Templates) => request<{ ok: true }>('PUT', '/api/admin/settings', { token, body: { templates } }),
    previewTemplate: (token: string, kind: TemplateKind, subject: string, message: string) => request<{ subject: string; text: string }>('POST', '/api/admin/templates/preview', { token, body: { kind, subject, message } }),
    limits: (token: string) => request<{ limits: { name: string; per: string; max: number; windowSeconds: number; note: string }[] }>('GET', '/api/admin/limits', { token }),
    backup: (token: string) => request<BackupStatus>('GET', '/api/admin/backup', { token }),
    backupNow: (token: string) => request<{ requestedAt: string }>('POST', '/api/admin/backup/run', { token }),
    update: (token: string, refresh = false) => request<UpdateStatus>('GET', `/api/admin/update${refresh ? '?refresh=1' : ''}`, { token }),
    setProfile: (token: string, profile: Partial<InstanceProfile>) =>
      request<{ ok: true }>('PUT', '/api/admin/settings', { token, body: { profile } }),
    setPolicy: (token: string, policy: Partial<ServerPolicy>) =>
      request<{ ok: true }>('PUT', '/api/admin/settings', { token, body: { policy } }),
    setRegistration: (token: string, registration: RegistrationMode) =>
      request<{ ok: true }>('PUT', '/api/admin/settings', { token, body: { registration } }),
    invites: (token: string) => request<{ invites: AdminInvite[] }>('GET', '/api/admin/invites', { token }),
    bulkInvite: (token: string, people: { email: string; name?: string }[], days: number, role: Role) =>
      request<{ results: { email: string; label: string; emailed: boolean; expiresAt?: string; code?: string; skipped?: string }[]; mail: boolean; warning?: string }>('POST', '/api/admin/invites/bulk', { token, body: { people, days, role } }),
    createInvite: (token: string, label: string, days: number, role: Role = 'user', email = '') =>
      request<{ code: string; emailed: boolean; invite: { id: string; label: string; expiresAt: string; role: Role }; warning?: string }>(
        'POST', '/api/admin/invites', { token, body: { label, days, role, ...(email ? { email } : {}) } },
      ),
    orgs: (token: string) => request<{ orgs: AdminOrg[] }>('GET', '/api/admin/orgs', { token }),
    deleteOrg: (token: string, id: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${id}`, { token }),
    /** A company invitation (decisions/0033, hosted): the code lets its holder create one company. */
    companyInvite: (token: string, label: string, email: string, days = 14) =>
      request<{ code: string; emailed: boolean; invite: { id: string; label: string; expiresAt: string }; warning?: string }>('POST', '/api/admin/company-invites', { token, body: { label, days, ...(email ? { email } : {}) } }),
    desk: (token: string) => request<{ tickets: StaffTicket[]; counts: Record<TicketStatus, number> }>('GET', '/api/admin/desk', { token }),
    ticket: (token: string, id: string) =>
      request<{ ticket: StaffTicket; messages: TicketMessage[] }>('GET', `/api/admin/desk/${encodeURIComponent(id)}`, { token }),
    replyTicket: (token: string, id: string, body: string, internal: boolean) =>
      request<{ ticket: StaffTicket }>('POST', `/api/admin/desk/${encodeURIComponent(id)}/messages`, { token, body: { body, internal } }),
    updateTicket: (token: string, id: string, patch: { status?: TicketStatus; priority?: 'normal' | 'high'; assignee?: string | null }) =>
      request<{ ticket: StaffTicket }>('PUT', `/api/admin/desk/${encodeURIComponent(id)}`, { token, body: patch }),
    approveAccess: (token: string, id: string, role: Role = 'user') =>
      request<{ ticket: StaffTicket; code: string; emailed: boolean }>('POST', `/api/admin/desk/${encodeURIComponent(id)}/approve`, { token, body: { role } }),
    resetTicket2fa: (token: string, id: string) =>
      request<{ ticket: StaffTicket; hadTwoFactor: boolean }>('POST', `/api/admin/desk/${encodeURIComponent(id)}/reset-2fa`, { token }),
    testMail: (token: string, to: string) => request<{ sent: true }>('POST', '/api/admin/mail/test', { token, body: { to } }),
    deleteInvite: (token: string, id: string) =>
      request<{ ok: true }>('DELETE', `/api/admin/invites/${encodeURIComponent(id)}`, { token }),
    /** The audit log as a file's text (B7), or what the page's filters match. */
    auditExport: async (token: string, format: 'csv' | 'json', query: AdminAuditQuery = {}): Promise<string> => {
      const { offset: _o, limit: _l, ...filters } = query
      const res = await fetch(`/api/admin/audit/export${qs({ ...filters, format })}`, { headers: { [AUTH_HEADER]: `Bearer ${token}` }, credentials: 'omit', cache: 'no-store' })
      if (!res.ok) throw new ApiError(res.status, 'export_failed', 'Could not export the audit log.')
      return res.text()
    },
    tenant: (token: string, id: string) => request<AdminTenant>('GET', `/api/admin/orgs/${encodeURIComponent(id)}`, { token }),
    updateTenant: (token: string, id: string, body: { seatLimit?: number | null; suspended?: boolean }) =>
      request<{ ok: true }>('PUT', `/api/admin/orgs/${encodeURIComponent(id)}`, { token, body }),
    claimDomain: (token: string, id: string, domain: string) =>
      request<{ domain: unknown }>('POST', `/api/admin/orgs/${encodeURIComponent(id)}/domains`, { token, body: { domain } }),
    verifyDomain: (token: string, id: string, domain: string) =>
      request<{ domain: unknown }>('POST', `/api/admin/orgs/${encodeURIComponent(id)}/domains/${encodeURIComponent(domain)}/verify`, { token }),
    releaseDomain: (token: string, id: string, domain: string) =>
      request<{ ok: true }>('DELETE', `/api/admin/orgs/${encodeURIComponent(id)}/domains/${encodeURIComponent(domain)}`, { token }),
    tokens: (token: string) => request<{ tokens: AdminApiToken[]; scopes: string[] }>('GET', '/api/admin/tokens', { token }),
    createToken: (token: string, body: { name: string; scopes: string[]; days: number | null }) =>
      request<{ token: string; info: AdminApiToken }>('POST', '/api/admin/tokens', { token, body }),
    revokeToken: (token: string, id: string) => request<{ ok: true }>('DELETE', `/api/admin/tokens/${encodeURIComponent(id)}`, { token }),
    insights: (token: string) => request<AdminInsights>('GET', '/api/admin/insights', { token }),
    reports: (token: string) => request<{ reports: { kind: string; title: string }[] }>('GET', '/api/admin/reports', { token }),
    report: (token: string, kind: string) => request<AdminReport>('GET', `/api/admin/reports/${encodeURIComponent(kind)}`, { token }),
    reportCsv: async (token: string, kind: string): Promise<string> => {
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(kind)}?format=csv`, { headers: { [AUTH_HEADER]: `Bearer ${token}` }, credentials: 'omit', cache: 'no-store' })
      if (!res.ok) throw new ApiError(res.status, 'export_failed', 'Could not download the report.')
      return res.text()
    },
    sendDigest: (token: string) => request<{ sent: number }>('POST', '/api/admin/digest', { token }),
    audit: (token: string, query: AdminAuditQuery = {}) =>
      request<{ records: AdminAudit[]; total: number; offset: number; limit: number; actions: string[] }>('GET', `/api/admin/audit${qs(query)}`, { token }),
    site: (token: string) => request<SiteState>('GET', '/api/admin/site', { token }),
    saveDraft: (token: string, content: SiteContent) =>
      request<{ ok: true; content: SiteContent }>('PUT', '/api/admin/site/draft', { token, body: { content } }),
    discardDraft: (token: string) => request<{ ok: true }>('DELETE', '/api/admin/site/draft', { token }),
    preview: (token: string, content: SiteContent, page: string) =>
      request<{ html: string }>('POST', '/api/admin/site/preview', { token, body: { content, page } }),
    publish: (token: string, note: string) =>
      request<{ ok: true; version: string }>('POST', '/api/admin/site/publish', { token, body: { note } }),
    rollback: (token: string, version: string) =>
      request<{ ok: true }>('POST', `/api/admin/site/rollback/${encodeURIComponent(version)}`, { token }),
    uploadMedia: (token: string, name: string, data: string) =>
      request<{ media: SiteMedia }>('POST', '/api/admin/media', { token, body: { name, data } }),
    deleteMedia: (token: string, id: string) =>
      request<{ ok: true }>('DELETE', `/api/admin/media/${encodeURIComponent(id)}`, { token }),
  },
}

export interface EmergencyGrant { id: string; label: string; waitDays: number; status: string; granteePublicKey: string | null; granteeSigningKey?: string | null; requestedAt: string | null; opensAt: string | null }
export interface EmergencyTrust { id: string; fromName: string; waitDays: number; status: string; requestedAt: string | null; opensAt: string | null }
export interface AdminOrg {
  id: string; hint: string; kind?: 'team' | 'direct'; createdAt: string; ownerId: string | null; members: number; awaiting: number; pending: number
  collections: number; items: number; rotationDue: number; policies: OrgPolicies
  seatLimit?: number | null; suspended?: boolean; domains?: { domain: string; verifiedAt?: string }[]
}
/** 'guest' (decisions/0032, 2d): only the collections given, maybe until a date. */
export type OrgRole = 'owner' | 'admin' | 'member' | 'guest'
export type SharePermission = 'view' | 'edit' | 'manage'
export interface OrgPolicies { requireTwoFactor: boolean; minPasswordScore: number; maxIdleMinutes: number | null }
export interface OrgRow { id: string; nameBlob: string; hint: string; kind?: 'team' | 'direct'; recovery?: { createdAt: string; publicKey: string } | null; role: OrgRole; status: 'accepted' | 'confirmed'; orgKeyBlob?: string; policies: OrgPolicies; policyGap: string | null; until?: string; ended?: boolean; suspended?: boolean }
export interface OrgInvitation { orgId: string; hint: string; role: OrgRole; invitedAt: string }
export interface OrgMember { userId: string; role: OrgRole; status: 'accepted' | 'confirmed'; label: string; publicKey: string; joinedAt: string; confirmedAt: string | null; pendingGroups?: string[]; signingPublicKey?: string | null; currentSigningKey?: string | null; endorsement?: string | null; until?: string; ended?: boolean; onlyManagerOf?: string[] }
export interface OrgPending { id: string; label: string; role: OrgRole; invitedAt: string; groups?: string[]; until?: string }
export interface GroupRow { id: string; nameBlob: string; members: string[]; collections: { collectionId: string; permission: SharePermission; hidePasswords: boolean; set?: string }[] }
/** A named bundle of what someone may do in a collection (decisions/0032, 2b). */
export interface PermissionSet { id: string; name: string; level: SharePermission; reveal: boolean; fill: boolean; export: boolean; builtin?: true }
export interface CollectionRow {
  id: string; nameBlob: string; keyVersion: number; rotationNeeded: boolean; recoveryCovered?: boolean
  access: { keyBlob: string; keyVersion: number; permission: SharePermission; hidePasswords: boolean; rights?: { set: string; reveal: boolean; fill: boolean; export: boolean }; until?: string; signature?: string; signedBy?: string } | null
  requested?: boolean
}

export type NoteKind = 'share-opened' | 'access-request' | 'access-granted' | 'access-denied' | 'access-ended' | 'sensitive-opened' | 'org-invite' | 'member-accepted' | 'backup-failed' | 'org-recovered'
  | 'emergency-request' | 'emergency-invite' | 'emergency-accepted' | 'emergency-confirmed' | 'emergency-approved' | 'emergency-rejected' | 'emergency-stopped' | 'emergency-left' | 'support-reply'
export interface Note { id: string; kind: NoteKind; at: string; read: boolean; data: Record<string, string | number | boolean | null> }
export type TicketStatus = 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed'
export interface Ticket {
  id: string; number: number; kind: 'access' | 'signin' | 'support'; subject: string; category: string
  status: TicketStatus; createdAt: string; updatedAt: string; lastFrom: 'requester' | 'staff'; emailUpdates: boolean
}
export interface StaffTicket extends Ticket {
  priority: 'normal' | 'high'; assignee: string | null; closedAt: string | null
  /** An access request already approved: an invitation was issued. */
  invited?: boolean
  /** The assignee's label or address, for other staff. */
  assigneeName?: string | null
  requester: { userId: string | null; name: string | null; email: string | null; emailErased: boolean }
}
export interface TicketMessage { at: string; from: 'requester' | 'staff'; author: string; body: string; internal: boolean }
export interface DeviceSession { id: string; device: string; name?: string; ip: string; createdAt: string; lastUsedAt: string; current: boolean }
export type RegistrationMode = 'closed' | 'invite' | 'open'
/** A two-factor code: six digits from the authenticator app, or a recovery code. */
export type SecondFactor = { totpCode: string } | { recoveryCode: string } | { webauthn: Record<string, unknown> }
/** What the server offers when it asks for a second factor (decisions/0022). */
export interface SecondFactorOffer { methods: string[]; webauthn: Record<string, unknown> | null }
/** Public key in the clear (base64url, 65 bytes); private key sealed under the vault key. */
export interface Identity { publicKey: string; wrappedPrivateKey: string; signingPublicKey?: string; wrappedSigningKey?: string }
export type Role = 'owner' | 'admin' | 'support' | 'marketing' | 'viewer' | 'user'
export type Permission =
  | 'overview.read' | 'users.read' | 'users.write' | 'roles.write' | 'invites.read' | 'invites.write'
  | 'settings.write' | 'audit.read' | 'site.read' | 'site.write' | 'site.publish' | 'desk.read' | 'desk.write'

export type SiteContent = Record<string, Record<string, Record<string, unknown>>>
export interface SiteMedia { id: string; type: string; name: string; bytes: number; uploadedAt: string; uploadedBy: string }
export interface SiteField {
  key: string; label: string; type: 'text' | 'textarea' | 'bool' | 'select' | 'icon' | 'link' | 'image' | 'list'
  max?: number; hint?: string; options?: [string, string][]; fallback?: string
  min?: number; itemLabel?: string; fields?: SiteField[]
}
export interface SiteSchema { version: number; sections: { id: string; label: string; hint?: string; groups: { key: string; label: string; hint?: string; fields: SiteField[] }[] }[] }
export interface SiteState {
  schema: SiteSchema
  defaults: SiteContent
  live: { version: string | null; content: SiteContent; publishedAt: string | null; publishedBy: string | null }
  draft: { content: SiteContent; updatedAt: string | null; updatedBy: string | null } | null
  versions: { version: string; publishedAt: string | null; publishedBy: string | null; note: string | null }[]
  media: SiteMedia[]
}

export interface AdminOverview {
  users: number
  disabledUsers: number
  policyGapUsers: number
  twoFactorUsers: number
  inactiveUsers: number
  entries: number
  activeSessions: number
  /** When items and sessions were counted: up to five minutes ago. */
  countedAt: string
  activeInvites: number
  registration: RegistrationMode
  registrationForcedOpen: boolean
  lastBackup: { at: string | null; object: string | null; bytes: number | null } | null
  mail: boolean
  openTickets: number
  version: string
  serverTime: string
  uptimeSeconds: number
}

export interface AdminUser {
  /** The username (decisions/0037); null for an account not signed in since addresses were kept. */
  email?: string | null
  userId: string
  label: string | null
  createdAt: string
  lastLoginAt: string | null
  disabled: boolean
  isAdmin: boolean
  role: Role
  twoFactor: boolean
  policyGap: boolean
}

export interface AdminUserQuery {
  q?: string; role?: string; status?: '' | 'active' | 'disabled' | 'inactive' | 'never'; twoFactor?: '' | 'on' | 'off'; policy?: '' | 'miss'
  sort?: 'created' | 'lastLogin' | 'email'; dir?: 'asc' | 'desc'; offset?: number; limit?: number
}

export interface AdminUserPage {
  users: AdminUser[]; total: number; offset: number; limit: number
  counts: { all: number; active: number; disabled: number; inactive: number; never: number }
}

export interface AdminUserDetail {
  user: AdminUser
  entries: number
  folders: number
  accountPassword: boolean
  sessions: { device: string; ip: string; createdAt: string; lastUsedAt: string }[]
  orgs: { orgId: string; name: string; role: string; kind: string }[]
  activity: { at: string; action: string; actor: string; actorLabel: string | null; detail: string | null }[]
}

export interface AdminInsights {
  attention: { id: string; level: 'high' | 'medium' | 'low'; count: number; title: string; detail: string; go: { tab: string; status?: string; twoFactor?: string; role?: string; policy?: string } }[]
  daily: { day: string; signin: number; 'signin-failed': number; signup: number }[]
  twoFactor: { on: number; off: number }
  roles: Record<string, number>
}

export interface AdminTenant {
  id: string; hint: string; createdAt: string | null; seatsUsed: number; seatLimit: number | null; suspended: boolean
  domains: { domain: string; token: string; claimedAt: string; verifiedAt?: string; record: { name: string; value: string } }[]
  atDomains: { userId: string; email: string }[]
  atDomainsTotal: number
}

export interface AdminApiToken { id: string; name: string; scopes: string[]; createdBy: string; createdAt: string; expiresAt: string | null; lastUsedAt?: string }

export interface AdminReport { kind: string; title: string; columns: string[]; rows: (string | number | boolean | null)[][] }

export interface AdminAuditQuery { actor?: string; action?: string; q?: string; from?: string; to?: string; offset?: number; limit?: number }

/** A query string from the set values of an object. */
function qs(query: object): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '' && v !== null) p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export interface AdminInvite {
  id: string
  label: string
  createdAt: string
  expiresAt: string
  usedAt: string | null
  usedBy: string | null
  /** Who joined with it (for those who may see accounts), and who made it. */
  usedByLabel: string | null
  createdByLabel: string | null
  /** Lets its holder create one company (decisions/0033). */
  company?: boolean
  role: Role
  status: 'active' | 'used' | 'expired'
}

export interface AdminAudit {
  at: string
  actor: string
  action: string
  target: string | null
  detail: string | null
  actorLabel: string | null
  targetLabel: string | null
}
