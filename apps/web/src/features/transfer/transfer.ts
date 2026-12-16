// Moving items into and out of the vault. Everything happens in this browser:
// a file is read here, its items are encrypted here, and only sealed blobs go
// to the server, in batches (POST /api/vault/import). Exports are built here
// from the decrypted vault and handed to the browser as a download.

import {
  type AttachmentRef,
  type EntryContent,
  type FolderContent,
  type KdfParams,
  fromBase64Url,
  isExportFile,
  kdfProblem,
  isWithinSizeLimit,
  Keyring,
  type OpenVault,
  type SealedVault,
  type VaultContent,
  createVault as newVault,
  openEntry,
  openVaults,
  openExport,
  openFolder,
  sealEntry,
  sealExport,
  sealFolder,
  UnsealError,
  unlock,
  unlockWithRecoveryKey,
  unwrapVaultKey,
  wipe,
} from '@vault/crypto'
import { MAX_FOLDER_DEPTH, type ImportedItem, duplicateKey, folderPath, readImport, toCsv } from '@vault/core'

import { ApiError, api } from '../../lib/api.js'
import { copyAttachment, deleteAttachments } from '../../lib/attachments.js'
import * as session from '../../lib/session.js'
import { deriveForAccount, loadSecretKey } from '../../lib/secretkey.js'
import type { Decrypted, Folder } from '../vault/model.js'
import { when } from '../../lib/format.js'

/** Files larger than this are not password exports. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024
/** A personal backup carries every item and up to 100 MB of attached files. */
export const MAX_BACKUP_BYTES = 160 * 1024 * 1024
/** The API's per-request limits (services/api/src/routes/vault.ts), and a
 *  byte budget that stays under the server's 4 MB body limit. */
const BATCH_ENTRIES = 100
const BATCH_FOLDERS = 50
const BATCH_BYTES = 3 * 1024 * 1024

/** What our encrypted export holds once opened. */
export interface ExportPayload {
  kind: 'vault-items'
  exportedAt: string
  folders: Folder[]
  /** Each with the id it had, so links between items can be put back, and the
   *  name of the vault it was in. Exports made before 2026-12-16 have neither. */
  entries: (EntryContent & { id?: string; vault?: string })[]
  /** The vaults those names belong to, without their keys. */
  vaults?: VaultContent[]
}

/** One item ready to import: its content, the folder path it belongs in, and
 *  from a Vault file also the id and the vault (by name) it had there. */
export interface Candidate { content: EntryContent; folder: string; sourceId?: string; vault?: string }

export interface Source {
  format: string
  candidates: Candidate[]
  warnings: string[]
  /** Encrypted attachment files a personal backup carries (D2). */
  attachments?: { id: string; blob: string }[]
  /** The vaults besides Personal that its items were in. */
  vaults?: VaultContent[]
}

export function fromImported(items: ImportedItem[]): Candidate[] {
  return items.map((it) => ({
    folder: it.folder,
    content: {
      name: it.name,
      type: it.type,
      ...(it.username ? { username: it.username } : {}),
      ...(it.password ? { password: it.password } : {}),
      ...(it.url ? { url: it.url } : {}),
      ...(it.notes ? { notes: it.notes } : {}),
      ...(it.totpSecret ? { totpSecret: it.totpSecret } : {}),
      ...(it.fields ? { fields: it.fields } : {}),
      tags: it.tags,
      customFields: it.customFields,
      favorite: it.favorite,
    },
  }))
}

/** Reads a picked file. Our own encrypted export needs its password, and a
 *  personal backup the master password (or recovery key) it was made under;
 *  the caller asks when `needsPassword` comes back. */
export function readSource(text: string): Source | { needsPassword: 'export' | 'backup' } {
  if (isPersonalBackup(text)) return { needsPassword: 'backup' }
  if (isExportFile(text)) return { needsPassword: 'export' }
  const r = readImport(text)
  return { format: r.format, candidates: fromImported(r.items), warnings: r.warnings }
}

export async function openOwnExport(text: string, password: string): Promise<Source> {
  const payload = await openExport<ExportPayload>(password, text)
  if (payload?.kind !== 'vault-items' || !Array.isArray(payload.entries)) throw new Error('This export does not hold Vault items.')
  const folders = Array.isArray(payload.folders) ? payload.folders : []
  return {
    format: 'Vault (encrypted export)',
    candidates: payload.entries.map((e) => {
      // Older exports left the vault's id, and what a collection allowed, in the
      // content; neither means anything here.
      const { folderId, id, vault, vaultId: _v, rights: _r, ...content } = e as typeof e & { vaultId?: unknown; rights?: unknown }
      return { content, folder: folderPath(folders, folderId), ...(typeof id === 'string' ? { sourceId: id } : {}), ...(typeof vault === 'string' ? { vault } : {}) }
    }),
    vaults: Array.isArray(payload.vaults) ? payload.vaults.filter((v) => typeof v?.name === 'string') : [],
    warnings: [],
  }
}

// ── Personal backups (decisions/0017) ─────────────────────────────────────

/** The server writes the format first, so a glance at the start suffices. */
export const isPersonalBackup = (text: string) => /^\s*\{\s*"format"\s*:\s*"vault-personal-backup"/.test(text.slice(0, 200))

export interface OpenedBackup {
  createdAt: string
  entries: (EntryContent & { id: string; vault?: string })[]
  vaults: VaultContent[]
  folders: Folder[]
  /** Items whose ciphertext did not open (damaged, or from another key). */
  failed: number
  attachments: { id: string; blob: string }[]
}

/** Opens a personal backup in this browser with the master password — or the
 *  recovery key — that was current when it was made. Nothing is sent
 *  anywhere. Throws UnsealError when the secret is wrong. */
export async function openPersonalBackup(text: string, secret: string, how: 'password' | 'recovery', email?: string): Promise<OpenedBackup> {
  let file: { format?: string; version?: number; createdAt?: string; kdf?: KdfParams; wrappedVaultKey?: string; recovery?: { wrappedVaultKey: string } | null; entries?: { id: string; blob: string; vaultId?: string }[]; vaults?: SealedVault[]; folders?: { id: string; blob: string }[]; attachments?: { id: string; blob: string }[] }
  try { file = JSON.parse(text) } catch { throw new Error('This backup file is damaged: it is not valid JSON.') }
  if (file.format !== 'vault-personal-backup' || file.version !== 1) throw new Error('This is not a Vault personal backup, or it is from a newer version.')
  let key: Uint8Array
  if (how === 'recovery') {
    if (!file.recovery?.wrappedVaultKey) throw new Error('This backup was made without a recovery key; use the master password.')
    key = await unlockWithRecoveryKey(secret, file.recovery.wrappedVaultKey)
  } else {
    if (!file.kdf || !file.wrappedVaultKey) throw new Error('This backup file is damaged: its key is missing.')
    // A file is something anyone could hand you: refuse a key-stretching
    // setting that would freeze this tab, or one too weak to be ours.
    if (file.kdf.algorithm === 'PBKDF2-HMAC-SHA256' ? !Number.isInteger(file.kdf.iterations) || file.kdf.iterations < 600_000 || file.kdf.iterations > 10_000_000 : kdfProblem(file.kdf) !== null) {
      throw new Error('This backup file uses key settings Vault does not create, so it was not opened.')
    }
    // A backup made with a secret key (decisions/0027) needs it: this
    // browser's copy, for the account signed in here.
    const kdf = file.kdf as KdfParams
    const sk = kdf.version === 2 && email ? await loadSecretKey(email) : undefined
    if (kdf.version === 2 && !sk) throw new Error('This backup was made by an account with a secret key, and this browser does not hold it. Open it with the recovery key instead.')
    try { key = (await unlock(secret, kdf, file.wrappedVaultKey, fromBase64Url(file.kdf.salt), sk ?? undefined)).vaultKey }
    finally { sk?.fill(0) }
  }
  try {
    let failed = 0
    const folders = (await Promise.all((file.folders ?? []).map(async (f) => {
      try { return { ...(await openFolder(f.id, f.blob, key)), id: f.id } } catch { failed++; return null }
    }))).filter((f): f is Folder => f !== null)
    // Items from every vault in the backup, each opened with its vault's key.
    const vaults = await openVaults(Array.isArray(file.vaults) ? file.vaults : [], key)
    const nameOf = new Map(vaults.map((v) => [v.id, v.name]))
    const ring = new Keyring(key, vaults)
    const entries = (await Promise.all((file.entries ?? []).map(async (e) => {
      try { const k = ring.keyFor(e.vaultId); if (!k) throw new Error('no key'); const vault = e.vaultId ? nameOf.get(e.vaultId) : undefined; return { ...(await openEntry(e.id, e.blob, k)), id: e.id, ...(vault ? { vault } : {}) } } catch { failed++; return null }
    }))).filter((e): e is EntryContent & { id: string; vault?: string } => e !== null)
    const attachments = (file.attachments ?? []).filter((a) => typeof a?.id === 'string' && typeof a?.blob === 'string')
    return { createdAt: file.createdAt ?? '', entries, folders, failed, attachments, vaults: vaults.map(({ id: _i, key: _k, ...content }) => content) }
  } finally {
    wipe(key)
  }
}

/** A backup's items, as import candidates in the folders they were in. */
export function backupSource(b: OpenedBackup): Source {
  return {
    format: `Vault personal backup (${when(b.createdAt)})`,
    candidates: b.entries.map(({ id, folderId, vault, ...content }) => ({ content, sourceId: id, folder: folderPath(b.folders, folderId), ...(vault ? { vault } : {}) })),
    vaults: b.vaults,
    warnings: b.failed ? [`${b.failed} item${b.failed === 1 ? '' : 's'} in the backup could not be opened and will be skipped.`] : [],
    attachments: b.attachments,
  }
}

/** Everything an item holds that tells two apart, whatever order it was
 *  written in: not its name, folder, tags or star. */
const bodyOf = (c: EntryContent) => JSON.stringify([
  c.type, c.password ?? '', (c.notes ?? '').trim(), c.totpSecret ?? '',
  Object.entries(c.fields ?? {}).filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b)),
  (c.customFields ?? []).filter((f) => f.value).map((f) => [f.label, f.value]),
])

/** When two items count as the same one. A login is its name, username and
 *  website. An item with neither username nor website (a card, a note) is
 *  its name and what it holds: two cards called "Visa" are two cards. */
const identity = (c: EntryContent) => `${duplicateKey(c)}\u0000${c.username?.trim() || c.url?.trim() ? '' : bodyOf(c)}`

export interface Plan {
  folders: { id: string; content: FolderContent; path: string }[]
  entries: { id: string; content: EntryContent; vault?: string }[]
  duplicates: number
  attachments?: { id: string; blob: string }[]
}

/** Decides what will be created: which folders are new (existing ones with
 *  the same path are reused), and which items are skipped as duplicates. */
export function plan(source: Candidate[], existing: { entries: Decrypted[]; folders: Folder[] }, opts: { skipDuplicates: boolean; intoFolder?: string }): Plan {
  // One here that does not decrypt is not "already here": the file may have it whole.
  const here = new Set(readable(existing.entries).map((e) => e.id))
  const known = new Map(readable(existing.entries).map((e) => [identity(e), e.id]))
  // Two lines of the file are one item only when they are the same throughout.
  const inFile = new Map<string, string>()
  // The id each item had, to the one it has here.
  const ids = new Map<string, string>()
  const byPath = new Map<string, string>()
  for (const f of existing.folders) byPath.set(folderPath(existing.folders, f.id).toLowerCase(), f.id)
  const created: Plan['folders'] = []

  const resolve = (path: string): string | undefined => {
    let parts = [opts.intoFolder ?? '', ...path.split(' / ')].map((p) => p.trim()).filter(Boolean)
    if (!parts.length) return undefined
    // Deeper than the vault allows: fold the rest into the last level.
    if (parts.length > MAX_FOLDER_DEPTH) parts = [...parts.slice(0, MAX_FOLDER_DEPTH - 1), parts.slice(MAX_FOLDER_DEPTH - 1).join(' - ')]
    let parentId: string | undefined
    for (let i = 0; i < parts.length; i++) {
      const key = parts.slice(0, i + 1).join(' / ').toLowerCase()
      let id = byPath.get(key)
      if (!id) {
        id = crypto.randomUUID()
        byPath.set(key, id)
        created.push({ id, path: parts.slice(0, i + 1).join(' / '), content: { name: parts[i]!, ...(parentId ? { parentId } : {}) } })
      }
      parentId = id
    }
    return parentId
  }

  let duplicates = 0
  const entries: Plan['entries'] = []
  for (const c of source) {
    const key = identity(c.content)
    const whole = `${key}\u0000${bodyOf(c.content)}`
    const same = !opts.skipDuplicates ? undefined : c.sourceId && here.has(c.sourceId) ? c.sourceId : known.get(key) ?? inFile.get(whole)
    if (same) { duplicates++; if (c.sourceId) ids.set(c.sourceId, same); continue }
    const id = crypto.randomUUID()
    inFile.set(whole, id)
    if (c.sourceId) ids.set(c.sourceId, id)
    const folderId = resolve(c.folder)
    entries.push({ id, content: { ...c.content, ...(folderId ? { folderId } : {}) }, ...(c.vault ? { vault: c.vault } : {}) })
  }
  // Links between items follow them to their new ids; one to an item that is
  // not here goes.
  for (const e of entries) {
    const related = (e.content.related ?? []).map((r) => ids.get(r)).filter((r): r is string => r !== undefined)
    const { related: _r, ...content } = e.content
    e.content = related.length ? { ...content, related } : content
  }
  return { folders: created, entries, duplicates }
}

/** Where imported items go: a vault and its key; null for Personal. */
export type Target = { vaultId: string; key: Uint8Array } | null

/** The vaults an import puts items back into, by name: those already here, and
 *  new ones for the rest. */
export async function targetsFor(names: string[], source: VaultContent[], have: { vaults: OpenVault[] }, accountKey: Uint8Array): Promise<Map<string, Target>> {
  const out = new Map<string, Target>()
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  for (const name of names) {
    const mine = have.vaults.find((v) => same(v.name, name))
    if (mine) { out.set(name, { vaultId: mine.id, key: mine.key }); continue }
    const made = [...out.entries()].find(([n]) => same(n, name))
    if (made) { out.set(name, made[1]); continue }
    const id = crypto.randomUUID()
    const { vault, sealed } = await newVault(id, source.find((v) => same(v.name, name)) ?? { name }, accountKey)
    await api.putVault(await session.token(), id, { key: sealed.key, blob: sealed.blob })
    out.set(name, { vaultId: id, key: vault.key })
  }
  return out
}

export interface ImportResult {
  created: number
  /** Items too large to store, by name. */
  tooLarge: string[]
  /** Attached files that were not stored, as "file (item)". */
  lostFiles: string[]
}

/** Puts a backup's attached files back and points the items at them. A file
 *  that is missing, damaged or over the quota is left off its item and named:
 *  it must not stop the items. */
async function storeFiles(p: Plan, inUse: Set<string>, lost: string[], stored: string[]): Promise<Plan['entries']> {
  const files = new Map((p.attachments ?? []).map((a) => [a.id, a.blob]))
  const taken = new Set(inUse)
  const put = async (id: string, blob: string) => { await api.attachments.put(await session.token(), id, blob); stored.push(id); taken.add(id) }
  const out: Plan['entries'] = []
  for (const e of p.entries) {
    const { attachments: refs, ...content } = e.content
    if (!refs?.length) { out.push(e); continue }
    const kept: AttachmentRef[] = []
    for (const ref of refs) {
      const miss = () => { lost.push(`${ref.name} (${e.content.name || 'Untitled'})`) }
      const blob = files.get(ref.id)
      if (!blob) { miss(); continue }
      try {
        let fresh = taken.has(ref.id)
        if (!fresh) {
          try { await put(ref.id, blob); kept.push(ref) } catch (err) {
            // It is on the server already: another item may hold it.
            if (err instanceof ApiError && err.status === 409) fresh = true
            else throw err
          }
        }
        if (fresh) { const c = await copyAttachment(ref, blob); await put(c.ref.id, c.blob); kept.push(c.ref) }
      } catch (err) {
        if (err instanceof UnsealError || (err instanceof ApiError && (err.status === 413 || err.status === 400))) { miss(); continue }
        throw err
      }
    }
    out.push({ ...e, content: kept.length ? { ...content, attachments: kept } : content })
  }
  return out
}

/** Encrypts and uploads a plan in batches. `target` says which vault an item
 *  goes into; `inUse` is the files items here already hold. */
export async function runImport(p: Plan, vaultKey: Uint8Array, onProgress: (done: number, total: number) => void, opts: { target: (vault: string | undefined) => Target; inUse: Set<string> }): Promise<ImportResult> {
  onProgress(0, p.entries.length)
  const lostFiles: string[] = []
  const stored: string[] = []
  let entries: Plan['entries']
  try {
    entries = await storeFiles(p, opts.inUse, lostFiles, stored)
  } catch (err) {
    // No item was saved yet, so nothing points at these.
    await deleteAttachments(stored).catch(() => {})
    throw err
  }
  // Folders are the account's; entries are sealed for the vault they go into.
  const folders = await Promise.all(p.folders.map(async (f) => ({ id: f.id, blob: await sealFolder(f.id, f.content, vaultKey) })))
  const tooLarge: string[] = []
  // One request holds items of one vault.
  const byVault = new Map<string, { id: string; blob: string }[]>()
  for (const { id, content, vault } of entries) {
    const to = opts.target(vault)
    const blob = await sealEntry(id, content, to?.key ?? vaultKey)
    if (!isWithinSizeLimit(blob)) {
      tooLarge.push(content.name || 'Untitled')
      if (content.attachments?.length) await deleteAttachments(content.attachments.map((a) => a.id)).catch(() => {})
      continue
    }
    const list = byVault.get(to?.vaultId ?? '') ?? []
    list.push({ id, blob })
    byVault.set(to?.vaultId ?? '', list)
  }

  const total = entries.length - tooLarge.length
  onProgress(0, total)
  for (let i = 0; i < folders.length; i += BATCH_FOLDERS) {
    await api.importBulk(await session.token(), { folders: folders.slice(i, i + BATCH_FOLDERS), entries: [] })
  }
  let done = 0
  for (const [vaultId, sealed] of byVault) {
    let batch: typeof sealed = []
    let bytes = 0
    const flush = async () => {
      if (!batch.length) return
      await api.importBulk(await session.token(), { folders: [], entries: batch, ...(vaultId ? { vaultId } : {}) })
      done += batch.length
      onProgress(done, total)
      batch = []; bytes = 0
    }
    for (const e of sealed) {
      if (batch.length >= BATCH_ENTRIES || bytes + e.blob.length > BATCH_BYTES) await flush()
      batch.push(e); bytes += e.blob.length
    }
    await flush()
  }
  return { created: done, tooLarge, lostFiles }
}

/** Confirms the master password locally: the key it derives must open the
 *  account's wrapped vault key. Nothing is sent. */
export async function checkMasterPassword(state: session.Unlocked, password: string): Promise<boolean> {
  const me = await api.me(await session.token())
  const keys = await deriveForAccount(state, password)
  try {
    wipe(await unwrapVaultKey(me.wrappedVaultKey, keys.kek, 'master'))
    return true
  } catch {
    return false
  } finally {
    wipe(keys.kek)
  }
}

export const readable = (entries: Decrypted[]) => entries.filter((e) => !e.unreadable)

export async function encryptedExport(entries: Decrypted[], folders: Folder[], vaults: OpenVault[], password: string): Promise<string> {
  const nameOf = new Map(vaults.map((v) => [v.id, v.name]))
  const payload: ExportPayload = {
    kind: 'vault-items',
    exportedAt: new Date().toISOString(),
    folders,
    vaults: vaults.map(({ id: _i, key: _k, ...content }) => content),
    // Attached files are not in an export (only in personal backups): the
    // references would point at files the other end does not have.
    entries: readable(entries).map(({ id, vaultId, updatedAt: _u, unreadable: _r, attachments: _a, ...content }) => {
      const vault = vaultId ? nameOf.get(vaultId) : undefined
      return { ...content, id, ...(vault ? { vault } : {}) }
    }),
  }
  return sealExport(password, payload)
}

export function csvExport(entries: Decrypted[], folders: Folder[]): string {
  return toCsv(readable(entries).map((e) => ({ ...e, folder: folderPath(folders, e.folderId) })))
}

export { download } from '../../lib/download.js'

/** Today's date in the user's own time zone, as YYYY-MM-DD. */
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
