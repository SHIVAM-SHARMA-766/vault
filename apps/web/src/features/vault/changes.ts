// What differs between two versions of an item, in words, for someone whose
// save met a newer version: enough to decide whose to keep.

import type { EntryContent } from '@vault/crypto'

const LABELS: [keyof EntryContent, string][] = [
  ['name', 'name'], ['type', 'type'], ['username', 'username'], ['password', 'password'], ['url', 'website'], ['totpSecret', 'one-time code'],
  ['notes', 'notes'], ['fields', 'details'], ['customFields', 'custom fields'], ['tags', 'tags'], ['folderId', 'folder'],
  ['attachments', 'attached files'], ['passkeys', 'passkeys'], ['related', 'linked items'], ['favorite', 'favorite'], ['archived', 'archive'],
  ['rotateDays', 'password reminder'],
]

/** Nothing stored and an empty value read the same to a person. */
const plain = (v: unknown): string => {
  if (v === undefined || v === null || v === '' || v === false) return ''
  if (Array.isArray(v)) return v.length ? JSON.stringify(v) : ''
  if (typeof v === 'object') {
    const kept = Object.entries(v as Record<string, unknown>).filter(([, x]) => plain(x)).sort(([a], [b]) => a.localeCompare(b))
    return kept.length ? JSON.stringify(kept) : ''
  }
  return JSON.stringify(v)
}

export function changedFields(before: EntryContent, after: EntryContent): string[] {
  return LABELS.filter(([k]) => plain(before[k]) !== plain(after[k])).map(([, label]) => label)
}

/** An earlier version brought back: what was typed then (name, fields,
 *  notes, tags, links), on the item as it is kept now. Files and passkeys are
 *  not versioned: a file removed since was deleted with it, and a passkey
 *  saved since is still what the site expects, so the current ones stay. So
 *  do the star, the folder and the archive, which are where the item is
 *  kept rather than what it says. */
export function restoredVersion(then: EntryContent, now: EntryContent): EntryContent {
  const { folderId: _f, attachments: _a, passkeys: _p, archived: _r, favorite: _s, ...typed } = then
  return {
    ...typed,
    favorite: now.favorite,
    ...(now.folderId ? { folderId: now.folderId } : {}),
    ...(now.attachments?.length ? { attachments: now.attachments } : {}),
    ...(now.passkeys?.length ? { passkeys: now.passkeys } : {}),
    ...(now.archived ? { archived: true } : {}),
  }
}
