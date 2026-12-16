// Security-relevant events, kept for ninety days and then removed by the
// table's TTL at no charge.
//
// What is recorded is deliberately thin: what happened, when, and from where.
// No entry names, because the server cannot read them, and nothing that would
// make the log more sensitive than the ciphertext beside it.

import { randomUUID } from 'node:crypto'

import type { App } from '../context.js'
import { describeDevice } from '../device.js'
import type { LambdaEvent } from '../http.js'
import { activitySk, userPk } from '../keys.js'
import { notify, securityNotice } from '../mail.js'
import { addressOf, getSettings } from '../system.js'

export type ActivityKind =
  | 'register'
  | 'login'
  | 'unlock'
  | 'set-account-password'
  | 'change-account-password'
  | 'reset-account-password'
  | 'sso-login'
  | 'recovery-login'
  | 'change-password'
  | 'add-secret-key'
  | 'remove-secret-key'
  | 'rotate-recovery-key'
  | 'enrol-identity'
  | 'reset-password-with-recovery-key'
  | 'enable-2fa'
  | 'add-security-key'
  | 'remove-security-key'
  | 'add-passkey'
  | 'upgrade-kdf'
  | 'remove-passkey'
  | 'passkey-login'
  | 'disable-2fa'
  | 'regenerate-2fa-recovery-codes'
  | 'used-2fa-recovery-code'
  | 'revoke-session'
  | 'emergency-request'
  | 'emergency-access'
  | 'share-create'
  | 'share-open'

/** Changes to who can get in. Their owner is emailed each time, not only told
 *  in the activity list, which someone inside the account can see past. */
const TELL_OWNER: Partial<Record<ActivityKind, string>> = {
  'change-password': 'Your master password was changed',
  'reset-password-with-recovery-key': 'A new master password was set with your recovery key',
  'set-account-password': 'An account password was set',
  'change-account-password': 'Your account password was changed',
  'reset-account-password': 'Your account password was reset by email',
  'add-secret-key': 'A secret key was added to your account',
  'remove-secret-key': 'The secret key was removed from your account',
  'rotate-recovery-key': 'A new recovery key was issued, and the old one stopped working',
  'enable-2fa': 'An authenticator app was added to your sign-in',
  'disable-2fa': 'The authenticator app was removed from your sign-in',
  'add-security-key': 'A security key was added to your sign-in',
  'remove-security-key': 'A security key was removed from your sign-in',
  'regenerate-2fa-recovery-codes': 'New two-factor recovery codes were issued, and the old ones stopped working',
  'used-2fa-recovery-code': 'A two-factor recovery code was used',
  'add-passkey': 'A passkey that opens your vault was added',
  'remove-passkey': 'A passkey that opened your vault was removed',
}

/** Best effort; never waited for, never fails the change. */
async function tellOwner(app: App, userId: string, what: string, event: LambdaEvent): Promise<void> {
  const to = app.mailer ? await addressOf(app, userId) : null
  const { userAgent, sourceIp } = event.requestContext.http
  if (to) await notify(app, { to, ...securityNotice(app.config.origin, what, describeDevice(userAgent), sourceIp, new Date(app.now()).toUTCString()) })
}

/** Best effort. A failure to record an event must never fail the operation
 *  that succeeded — losing a log line is far better than telling a user their
 *  password change did not work when it did. */
export async function recordActivity(
  app: App,
  userId: string,
  kind: ActivityKind,
  event: LambdaEvent,
): Promise<void> {
  const at = new Date(app.now()).toISOString()
  const what = TELL_OWNER[kind]
  if (what) void tellOwner(app, userId, what, event).catch(() => {})
  try {
    await app.store.put({
      pk: userPk(userId),
      sk: activitySk(at, randomUUID().slice(0, 8)),
      kind,
      at,
      ip: event.requestContext.http.sourceIp,
      userAgent: (event.requestContext.http.userAgent ?? '').slice(0, 200),
      expiresAt: Math.floor(app.now() / 1000) + (await getSettings(app)).policy.activityDays * 86_400,
    })
  } catch (err) {
    console.error('failed to record activity', kind, err)
  }
}
