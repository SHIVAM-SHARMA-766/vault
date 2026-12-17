// An account's preferences: theme, auto-lock, clipboard clearing, generator
// defaults. Sealed under the vault key like an entry, so the server keeps
// them for every device without learning even how long someone likes their
// passwords. One small blob per account; the client owns its shape.

import type { App } from '../context.js'
import { HttpError, type LambdaEvent, type LambdaResponse, badRequest, json, parseJsonBody } from '../http.js'
import { PREFS_SK, userPk } from '../keys.js'
import { requireSealed } from '../validate.js'

/** Settings, the generator history and a person's item templates (twenty
 *  templates of twenty fields fit with room to spare); anything bigger is not
 *  preferences. */
export const PREFS_MAX_BYTES = 48 * 1024

export async function getPrefs(app: App, userId: string): Promise<LambdaResponse> {
  const item = await app.store.get(userPk(userId), PREFS_SK)
  return json(200, item ? { blob: String(item['blob']), updatedAt: String(item['updatedAt']) } : { blob: null })
}

/** Saves the sealed preferences. A client that read them first sends `base`:
 *  the updatedAt it read, or '' when there were none. If they were saved
 *  again meanwhile (another device, another tab), the save is refused, so the
 *  client can merge its one change into the newer copy instead of putting an
 *  old copy back over it. Without `base` (older clients) nothing is checked. */
export async function putPrefs(app: App, userId: string, event: LambdaEvent): Promise<LambdaResponse> {
  const body = parseJsonBody<{ blob?: unknown; base?: unknown }>(event)
  const blob = requireSealed(body.blob, 'blob', PREFS_MAX_BYTES)
  const existing = await app.store.get(userPk(userId), PREFS_SK)
  const previous = existing ? String(existing['updatedAt']) : ''
  if (body.base !== undefined && body.base !== null) {
    if (typeof body.base !== 'string') throw badRequest('base must be the updatedAt of the preferences that were read, or an empty string.')
    if (previous !== body.base) throw new HttpError(409, 'changed_elsewhere', 'Your preferences were changed on another device. Read them again and retry.')
  }
  // Each save gets a later time than the one before, even within the same
  // millisecond, so a copy read before it never matches afterwards.
  const updatedAt = new Date(Math.max(app.now(), (Date.parse(previous) || 0) + 1)).toISOString()
  await app.store.put({ pk: userPk(userId), sk: PREFS_SK, blob, updatedAt })
  return json(200, { updatedAt })
}
