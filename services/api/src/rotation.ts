// Single-use sign-in tokens, and the one honest way to present one twice.
//
// A refresh token and an account token are each replaced when used. One that
// comes back after being replaced normally means somebody holds a copy, and
// every sign-in ends. But an answer can also be lost on the way (a phone
// leaving Wi-Fi): the server has moved on and the device still holds the old
// token. For a minute after a token is used, presenting it again replaces
// its successor instead.
//
// A thief gains nothing lasting from that minute: only one of the two ends up
// with a token that works, and the other's next use is a replay with no such
// excuse, which ends every sign-in as before (decisions/0036).

import type { App } from './context.js'
import type { Item } from './store.js'

export const RETRY_SECONDS = 60

const spentSk = (sk: string) => `SPENT#${sk}`

export type Found =
  /** The record to replace: the token's own, or its undelivered successor's. */
  | { row: Item; retryUntil?: number }
  /** Signed out since; nothing suggests a copy. */
  | 'gone'
  /** Used before, and not just now: a copy exists. */
  | 'replayed'

export async function findToken(app: App, pk: string, prefix: string, id: string): Promise<Found> {
  const row = await app.store.get(pk, prefix + id)
  if (row) return { row }
  const now = Math.floor(app.now() / 1000)
  const spent = await app.store.get(pk, spentSk(prefix + id))
  if (!spent || Number(spent['expiresAt']) <= now) return 'replayed'
  const next = prefix + String(spent['next'])
  const successor = await app.store.get(pk, next)
  if (successor) return { row: successor, retryUntil: Number(spent['expiresAt']) }
  return (await app.store.get(pk, spentSk(next))) ? 'replayed' : 'gone'
}

/** Retires what `findToken` found, now that `nextId` has been issued. The
 *  minute runs from the first use; retries do not extend it. */
export async function retireToken(app: App, pk: string, prefix: string, id: string, found: { row: Item; retryUntil?: number }, nextId: string): Promise<void> {
  await app.store.put({ pk, sk: spentSk(prefix + id), next: nextId, expiresAt: found.retryUntil ?? Math.floor(app.now() / 1000) + RETRY_SECONDS })
  await app.store.delete(found.row.pk, found.row.sk)
}
