// Telling someone that the people who run the server changed their account:
// two-factor turned off, an account password cleared, a role, disabled,
// deleted. Each goes to their own activity list and, where the server sends
// mail, to their address, so a change staff made by mistake, or one made with
// a stolen staff account, does not pass unseen by the person it is about.
//
// The message says staff did it but not who: the audit log has the name, and
// a person asks the support address rather than one administrator.

import { randomUUID } from 'node:crypto'

import type { App } from './context.js'
import { activitySk, userPk } from './keys.js'
import { notify, staffNotice } from './mail.js'
import { addressOf, getSettings } from './system.js'

export type StaffChange = 'staff-reset-2fa' | 'staff-reset-account-password' | 'staff-signed-out' | 'staff-role' | 'staff-disabled' | 'staff-enabled' | 'staff-deleted'

const WORDS: Record<StaffChange, { what: string; next: string } | null> = {
  'staff-reset-2fa': { what: 'Two-factor sign-in was turned off for your account', next: 'Your passwords alone now sign you in. Turn two-factor sign-in on again in Settings → Security.' },
  'staff-reset-account-password': { what: 'Your account password was cleared', next: 'To sign in, choose "Other ways to sign in", then "Use my master password". You then choose a new account password. Your vault and master password are unchanged.' },
  'staff-disabled': { what: 'Your account was disabled', next: 'You are signed out everywhere and cannot sign in for now. Your vault is kept, still encrypted.' },
  'staff-enabled': { what: 'Your account was enabled again', next: 'You can sign in as before.' },
  'staff-deleted': { what: 'Your account was deleted', next: 'Your vault was deleted with it, and nobody can bring it back for you.' },
  'staff-role': { what: 'Your role on this server changed', next: '' },
  // In their activity list only: every device says it was signed out.
  'staff-signed-out': null,
}

/** Best effort: the change has been made and audited already. For a deleted
 *  account, `to` is its address, read before it went. `mail: false` when a message went already. */
export async function tellPerson(app: App, userId: string, change: StaffChange, opts: { to?: string | null; next?: string; mail?: boolean } = {}): Promise<void> {
  try {
    if (change !== 'staff-deleted') {
      const at = new Date(app.now()).toISOString()
      // No address or device: those would be the administrator's.
      await app.store.put({
        pk: userPk(userId), sk: activitySk(at, randomUUID().slice(0, 8)), kind: change, at, ip: '', userAgent: '',
        expiresAt: Math.floor(app.now() / 1000) + (await getSettings(app)).policy.activityDays * 86_400,
      })
    }
    const words = WORDS[change]
    const to = words && app.mailer && opts.mail !== false ? opts.to ?? await addressOf(app, userId) : null
    if (words && to) void notify(app, { to, ...staffNotice(app.config.origin, words.what, opts.next ?? words.next, new Date(app.now()).toUTCString()) })
  } catch (err) {
    console.error('staff change not told', change, (err as Error).message)
  }
}
