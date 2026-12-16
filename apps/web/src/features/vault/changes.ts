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
