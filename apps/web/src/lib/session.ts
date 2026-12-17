// What an unlocked vault holds, and where it holds it.
//
// In memory, in a module-level variable, and nowhere else. Not localStorage,
// not sessionStorage, not IndexedDB, not a cookie. The consequence is that a
// page reload locks the vault and the master password has to be typed again —
// a deliberate trade against convenience, and the reason a stolen laptop with
// a closed tab yields nothing.
//
// See docs/threat-model.md, A5.

import { effectiveLockMinutes } from '@vault/core'
import { wipe } from '@vault/crypto'

import { ApiError, api, type KdfParams, type Permission, type Role, type Session } from './api.js'

export interface Unlocked {
  userId: string
  email: string
  /** Decrypts everything. Never leaves this module except to the crypto
   *  package, and never crosses the network in any form. */
  vaultKey: Uint8Array
  accessToken: string
  refreshToken: string
  kdf: KdfParams
  /** When the access token stops being accepted, as epoch milliseconds. */
  accessExpiresAt: number
  /** Whether the server lists this account as an operator. Only decides
   *  whether the admin panel is offered; every admin route checks again. */
  isAdmin?: boolean
  role?: Role
  /** Whether this account may create a company (decisions/0033). */
  canCreateCompany?: boolean
  permissions?: Permission[]
  /** What the server policy asks that this account has not done yet. */
  policyGap?: string | null
  /** The server's sharing policy (G4): links allowed, and their longest life in days. */
  shareLinks?: { allowed: boolean; maxDays: number }
}

/** Updates fields of the unlocked state without touching the keys. */
export function patch(fields: Partial<Pick<Unlocked,
  'userId' | 'isAdmin' | 'role' | 'canCreateCompany' | 'permissions' | 'policyGap' | 'shareLinks' | 'kdf' | 'accessToken' | 'refreshToken' | 'accessExpiresAt'
>>): void {
  if (!current) return
  current = { ...current, ...fields }
  notify()
}

let current: Unlocked | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null

/** The idle lock is the person's choice (Settings → Preferences, fifteen
 *  minutes unless they change it), shortened by the strictest organization
 *  policy they are under and by the server's policy. None can lengthen what
 *  another set. */
let userIdleMinutes = 15
let policyIdleMinutes: number | null = null
let serverIdleMinutes: number | null = null
let idleMs = 15 * 60_000
function updateIdle(): void {
  const limits = [policyIdleMinutes, serverIdleMinutes].filter((m): m is number => !!m && m > 0)
  const next = effectiveLockMinutes({ lockMinutes: userIdleMinutes }, limits.length ? Math.min(...limits) : null) * 60_000
  if (next !== idleMs) { idleMs = next; if (current) resetIdleTimer() }
}
/** An organization's policy (null: none sets one). */
export function setIdleLimit(minutes: number | null): void { policyIdleMinutes = minutes; updateIdle() }
/** The server's policy (null: it sets none). */
export function setServerIdleLimit(minutes: number | null): void { serverIdleMinutes = minutes; updateIdle() }
/** The person's own preference. */
export function setUserIdle(minutes: number): void { userIdleMinutes = minutes; updateIdle() }
/** Minutes until an idle vault locks, as things stand. */
export function idleMinutes(): number { return idleMs / 60_000 }

/** Lock the moment the tab is hidden (a preference, off by default). */
let lockOnHide = false
export function setLockOnHide(on: boolean): void { lockOnHide = on }

type Listener = (state: Unlocked | null) => void
const listeners = new Set<Listener>()

function notify(): void {
  for (const listener of listeners) listener(current)
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function get(): Unlocked | null {
  return current
}

export function unlock(state: Unlocked): void {
  current = state
  resetIdleTimer()
  notify()
}

/** Work that must reach the server before a lock ends the session: a
 *  preference change saved a moment before the person locks. */
const finishing = new Set<Promise<unknown>>()
/** The state just locked, kept only while such work finishes. */
let closing: Unlocked | null = null
const FINISH_MS = 5_000

/** Lets a lock wait, briefly, for a save already on its way. */
export function finishBeforeLock<T>(work: Promise<T>): Promise<T> {
  finishing.add(work)
  const done = () => { finishing.delete(work) }
  work.then(done, done)
  return work
}

/** An access token for the session that holds this vault key: the open one,
 *  or one locked a moment ago whose last save is still finishing. Only code
 *  that already holds the key can ask, so nothing else outlives a lock. */
export async function tokenFor(vaultKey: Uint8Array): Promise<string> {
  if (current?.vaultKey === vaultKey) return token()
  if (closing?.vaultKey === vaultKey && Date.now() < closing.accessExpiresAt) return closing.accessToken
  throw new Error('locked')
}

/** Forgets everything. The vault key is overwritten first — best effort, since
 *  a JavaScript engine may have copied the bytes during garbage collection and
 *  nothing here can reach those copies, but the live copy is gone. The screen
 *  locks at once; a save already on its way gets a few seconds to finish
 *  first, unless the page is going away. */
export function lock(event?: unknown): void {
  const was = current
  current = null
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  notify()
  if (!was) return
  // End the server session too, or every lock would leave a refresh token
  // alive for thirty days.
  const finish = () => {
    if (closing === was) closing = null
    endSession(was.refreshToken)
    wipe(was.vaultKey)
  }
  const leaving = typeof PageTransitionEvent !== 'undefined' && event instanceof PageTransitionEvent
  if (!finishing.size || leaving) return finish()
  closing = was
  void Promise.race([
    Promise.allSettled([...finishing]),
    new Promise((resolve) => setTimeout(resolve, FINISH_MS)),
  ]).then(finish)
}

export function resetIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => lock(), idleMs)
}

/** Ends a server session by its refresh token; keepalive lets it finish while
 *  the tab closes. */
function endSession(refreshToken: string): void {
  void fetch('/api/auth/signout', {
    method: 'POST', keepalive: true, credentials: 'omit', cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  }).catch(() => { /* the session expires on its own */ })
}

/** An access token good for at least the next minute, renewing it if not.
 *
 *  Refresh tokens are single use: presenting one twice is what the server
 *  treats as a stolen one, and every device is signed out. So everything that
 *  asks while a renewal is running waits for that one. */
let renewing: Promise<string> | null = null
export async function token(): Promise<string> {
  if (!current) throw new Error('locked')
  if (Date.now() < current.accessExpiresAt - 60_000) return current.accessToken
  renewing ??= renew(current).finally(() => { renewing = null })
  return renewing
}

/** The server said no: expired, revoked, disabled, or refused as a replay. */
const refused = (err: unknown) => err instanceof ApiError && (err.status === 401 || err.status === 403)

async function renew(held: Unlocked): Promise<string> {
  const same = () => current?.refreshToken === held.refreshToken
  let next: Session
  try {
    next = await api.refresh(held.refreshToken).catch(async (err: unknown) => {
      if (refused(err)) throw err
      // The connection dropped, or the server is restarting. Once more: the
      // server accepts the same token again for a minute (rotation.ts).
      await new Promise((r) => setTimeout(r, 1500))
      return api.refresh(held.refreshToken)
    })
  } catch (err) {
    if (refused(err)) {
      // Locking is the only honest response; the alternative is a screen that
      // appears signed in and fails every action.
      if (same()) lock()
      throw new Error('locked')
    }
    // Being offline is not being signed out: the vault, and anything being
    // typed into it, stays open, and the next request tries again.
    if (Date.now() < held.accessExpiresAt) return held.accessToken
    throw err
  }
  if (!same() || !current) {
    // Locked, or given a new session, while this was on its way.
    endSession(next.refreshToken)
    if (current) return (current as Unlocked).accessToken
    throw new Error('locked')
  }
  current = { ...current, accessToken: next.accessToken, refreshToken: next.refreshToken, accessExpiresAt: expiresAtFrom(next) }
  return current.accessToken
}

export function expiresAtFrom(session: Session): number {
  return Date.now() + session.expiresIn * 1000
}

// A closed or reloaded tab must not leave an unlocked vault behind in any
// form. There is nothing persisted to clear, so this drops the live copy and
// ends the server session.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', lock)
  document.addEventListener('visibilitychange', () => {
    if (lockOnHide && current && document.visibilityState === 'hidden') lock()
  })
  for (const event of ['click', 'keydown', 'pointermove'] as const) {
    window.addEventListener(event, () => {
      if (current) resetIdleTimer()
    }, { passive: true })
  }
}
