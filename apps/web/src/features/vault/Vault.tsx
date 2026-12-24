// The vault: filters and folders on the left, the list in the middle, one
// entry on the right. Data and its encryption live in model.ts; fields in
// fields.tsx; the editor and detail in their own files.

import { byName } from '../../lib/sort.js'
import { useEdition } from '../../lib/instance.js'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ISSUES, type ListSort, analyse, toggleSharedFavorite, applyTemplate, relatedItems, descendants, flattenTree, folderTree, folderPath, matches, subtitle, typeSpec } from '@vault/core'

import { Link } from '../../lib/router.js'
import { ApiError, api, changedElsewhere } from '../../lib/api.js'
import { changedFields, restoredVersion } from './changes.js'
import { checkBreaches } from '../../lib/breach.js'
import { deleteAttachments } from '../../lib/attachments.js'
import { useInstance } from '../../lib/instance.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconFolder, IconGlobe, IconInbox, IconPlus, IconRows, IconSearch, IconShield, IconStar, IconTrash, IconUpload } from '../../ui/icons.js'
import { usePhone } from '../../ui/usePhone.js'
import { useScrollEdges } from '../../ui/SectionChips.js'
import { LoadFailed, Monogram, TYPES, copySecret, typeInfo, useToast } from '../../ui/kit.js'
import * as prefs from '../../lib/prefs.js'
import { href, setLeaveGuard } from '../../lib/router.js'
import { ShortcutsPane } from './Shortcuts.js'
import { Shell } from '../../ui/Shell.js'
import { EntryDetail } from './EntryDetail.js'
import { EntryForm } from './EntryForm.js'
import { DeleteStep, NameStep } from './PaneStep.js'
import { VaultHome, rememberOpened } from './Home.js'
import { type Decrypted, PERSONAL, type Folder, emptyEntry, stripMeta, useVault } from './model.js'
import { type SharedEntry, canEdit, useTeams } from '../orgs/model.js'
import { type Filter, Sidebar, sameFilter } from './Sidebar.js'
import type { EntryContent, EntryType } from '@vault/crypto'
import { t } from '../../lib/i18n.js'

type Mode = { kind: 'view' } | { kind: 'edit'; draft: EntryContent; id?: string; collectionId?: string; vaultId?: string
  /** The version being edited, and whether a save from it was refused because the item changed elsewhere. */
  base?: string; stale?: boolean }
type Dialog = { kind: 'new'; parentId?: string } | { kind: 'rename'; folder: Folder } | { kind: 'delete'; folder: Folder }
  | { kind: 'vault-new' } | { kind: 'vault-rename'; id: string; name: string } | { kind: 'vault-delete'; id: string; name: string }
  | { kind: 'shortcuts' } | null

/** Which vault the screen shows: null for all of them, '' for Personal. */
const scopeKey = (userId: string | undefined) => `vault.scope.${userId ?? ''}`
function readScope(userId: string | undefined): string | null {
  try { const v = localStorage.getItem(scopeKey(userId)); return v === null ? null : v } catch { return null }
}

export function Vault({ state }: { state: session.Unlocked }) {
  const toast = useToast()
  const vault = useVault(state.vaultKey)
  const teams = useTeams(state.vaultKey)
  // Sharing with a person needs a second account (decisions/0030).
  const { features } = useEdition()
  const { folders } = vault
  // The vault being looked at: all of them, Personal (''), or one by id. Kept
  // per account on this device; one that no longer exists means all.
  const [scopeRaw, setScopeRaw] = useState<string | null>(() => readScope(state.userId))
  const scope = scopeRaw === null || scopeRaw === '' || vault.vaults.some((v) => v.id === scopeRaw) ? scopeRaw : null
  const setScope = (next: string | null) => {
    setScopeRaw(next)
    try { if (next === null) localStorage.removeItem(scopeKey(state.userId)); else localStorage.setItem(scopeKey(state.userId), next) } catch { /* storage blocked */ }
  }
  const vaultName = (id: string | undefined) => (id ? vault.vaults.find((v) => v.id === id)?.name ?? 'Vault' : PERSONAL)
  // A shared item's star is this person's own (prefs.sharedFavorites), not
  // what its content says.
  const view = prefs.usePrefs()
  const sharedStarred = useMemo(() => new Set(view.sharedFavorites), [view.sharedFavorites])
  // Personal entries and the shared items this account can open, together;
  // inside one vault, only that vault's own items.
  const entries: (Decrypted | SharedEntry)[] = useMemo(() => {
    const shared = teams.shared.map((e) => ({ ...e, favorite: sharedStarred.has(e.id) }))
    const all = [...vault.entries, ...shared].sort(byName)
    return scope === null ? all : all.filter((e) => !('collectionId' in e) && (e.vaultId ?? '') === scope)
  }, [vault.entries, teams.shared, sharedStarred, scope])
  const starShared = (id: string, on: boolean) => prefs.save(state.vaultKey, (p) => ({ sharedFavorites: toggleSharedFavorite(p.sharedFavorites, id, on) }))
  const vaultCounts = useMemo(() => {
    const c = new Map<string, number>()
    for (const e of vault.entries) if (!e.archived) c.set(e.vaultId ?? '', (c.get(e.vaultId ?? '') ?? 0) + 1)
    return c
  }, [vault.entries])
  const openCollections = useMemo(() => teams.collections.filter((c) => c.key), [teams.collections])
  const sharedOf = (e: Decrypted | null | undefined): SharedEntry | null => (e && 'collectionId' in e ? (e as SharedEntry) : null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>({ kind: 'view' })
  const [filter, setFilter] = useState<Filter>({ kind: 'all' })
  // Where the left column does not fit, it opens in place of the list.
  const [browsing, setBrowsing] = useState(false)
  // Something typed in the editor and not saved: leaving it asks first, in the
  // editor itself. `leaving` is where the person was going.
  const dirty = useRef(false)
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const leave = (go: () => void) => {
    if (!dirty.current) { go(); return }
    setLeaving(() => go)
    requestAnimationFrame(() => document.getElementById('editor-keep')?.focus())
  }
  // A new form after discarding, also when the next thing is another new item.
  const [formNo, setFormNo] = useState(0)
  const onDirty = (d: boolean) => {
    dirty.current = d
    setLeaveGuard(d ? leave : null)
    if (!d) setLeaving(null)
  }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn); setLeaveGuard(null) }
  }, [])
  useEffect(() => { if (mode.kind !== 'edit') onDirty(false) }, [mode.kind])
  const browseRef = useRef<HTMLButtonElement>(null)
  const stopBrowsing = () => { setBrowsing(false); requestAnimationFrame(() => browseRef.current?.focus()) }
  // Any change of view, such as a folder just made, shows its items.
  useEffect(() => { setBrowsing(false) }, [filter, scope])
  // Opened items, for "Opened lately" on the home pane.
  useEffect(() => { if (selectedId && state.userId) rememberOpened(state.userId, selectedId) }, [selectedId, state.userId])
  const [query, setQuery] = useState('')
  const phone = usePhone()
  const [dialog, setDialog] = useState<Dialog>(null)
  // Going somewhere else leaves a half-done folder or vault step behind.
  useEffect(() => setDialog(null), [selectedId, filter, scope])
  // Several items picked for one action (E5); null when not selecting.
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [bulkConfirm, setBulkConfirm] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  // Keyboard shortcuts (E4; the list is in Shortcuts.tsx). Single keys
  // only when nothing is being typed and no step is open in the pane.
  const keyState = useRef({ mode, dialog, picked, selectedId, visible: [] as Decrypted[] })
  const toSearch = () => { searchRef.current?.focus(); searchRef.current?.select() }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const k = keyState.current
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); toSearch(); return }
      if (k.dialog?.kind === 'shortcuts' && !typing && (e.key === 'Escape' || e.key === '?')) { e.preventDefault(); setDialog(null); return }
      if (typing || k.dialog || e.ctrlKey || e.metaKey || e.altKey) {
        if (e.key === 'Escape' && !typing && !k.dialog && k.mode.kind !== 'edit') setSelectedId(null)
        return
      }
      const step = (d: number) => {
        const list = k.visible
        if (!list.length) return
        const i = list.findIndex((x) => x.id === k.selectedId)
        const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + d))]!
        leave(() => { setSelectedId(next.id); setMode({ kind: 'view' }) })
        document.querySelector(`[data-row="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
      }
      switch (e.key) {
        case '/': e.preventDefault(); toSearch(); break
        case 'n': if (k.mode.kind !== 'edit') { e.preventDefault(); startNew() } break
        case 'j': e.preventDefault(); step(1); break
        case 'k': e.preventDefault(); step(-1); break
        case 'e': { const sel = entries.find((x) => x.id === k.selectedId); if (sel && k.mode.kind !== 'edit' && !sel.unreadable) { e.preventDefault(); edit(sel) } break }
        case 's': e.preventDefault(); setPicked((p) => (p ? null : new Set())); break
        case 'l': e.preventDefault(); session.lock(); break
        case '?': e.preventDefault(); setDialog({ kind: 'shortcuts' }); break
        case 'Escape':
          if (k.picked) setPicked(null)
          else if (k.mode.kind === 'edit') leave(() => setMode({ kind: 'view' }))
          else setSelectedId(null)
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // Re-bound every render, so the handler always sees current state.
  })

  const folderIds = useMemo(() => new Set(folders.map((f) => f.id)), [folders])
  const inFolder = (e: Decrypted) => (e.folderId && folderIds.has(e.folderId) ? e.folderId : undefined)

  // Archived items stay out of every list, count and check but the Archive.
  const active = useMemo(() => entries.filter((e) => !e.archived), [entries])
  // Whether the account holds anything at all, in any vault: an empty vault
  // beside a full one is not a new account.
  const anyItems = vault.entries.length + teams.shared.length > 0
  const scopeName = scope === null ? undefined : scope === '' ? PERSONAL : vault.vaults.find((v) => v.id === scope)?.name
  // Links stay within one place: personal items, or one collection's.
  const placeOf = (e: Decrypted | null | undefined) => sharedOf(e)?.collectionId ?? ''
  const samePlace = (place: string) => entries.filter((e) => !e.unreadable && placeOf(e) === place)
  // Breach results, by password, for this unlock only (lib/breach.ts).
  const [breaches, setBreaches] = useState<Map<string, number> | null>(null)
  const [breachProgress, setBreachProgress] = useState<string | null>(null)
  const instance = useInstance()
  const health = useMemo(() => {
    const ok = active.filter((e) => !e.unreadable)
    const hit = new Set(breaches ? ok.filter((e) => e.password && (breaches.get(e.password) ?? 0) > 0).map((e) => e.id) : [])
    const exposed = new Set(ok.filter((e) => (e as SharedEntry).exposed).map((e) => e.id))
    return analyse(ok, Date.now(), hit, exposed)
  }, [active, breaches])

  async function runBreachCheck() {
    setBreachProgress('Checking…')
    try {
      const passwords = active.filter((e) => !e.unreadable && e.password && ['login', 'wifi', 'database', 'server'].includes(e.type)).map((e) => e.password!)
      setBreaches(await checkBreaches(passwords, (done, total) => setBreachProgress(`Checking… ${done} of ${total}`)))
      setBreachProgress(null)
    } catch (err) {
      setBreachProgress(null)
      toast(err instanceof Error ? err.message : 'The breach check failed.', 'error')
    }
  }

  // The vault has never been read in this session: nothing here may say it is empty.
  const unread = !vault.loaded && !vault.loading
  const counts = useMemo(() => {
    if (unread) return {}
    const c: Record<string, number> = { all: active.length, favorites: 0, unfiled: 0, health: [...health.issues.values()].filter((l) => l.some((i) => i !== 'twofactor')).length, archive: entries.length - active.length }
    for (const e of active) {
      c[e.type] = (c[e.type] ?? 0) + 1
      if (e.template) c[`tpl:${e.template}`] = (c[`tpl:${e.template}`] ?? 0) + 1
      const sh = sharedOf(e)
      if (sh) c[`coll:${sh.collectionId}`] = (c[`coll:${sh.collectionId}`] ?? 0) + 1
      if (e.favorite) c['favorites']! += 1
      if (!inFolder(e) && !sharedOf(e)) c['unfiled']! += 1
    }
    return c
  }, [entries, folderIds, health, unread])

  // A folder's count includes everything beneath it.
  const folderCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of folders) {
      const ids = descendants(folders, f.id)
      m.set(f.id, active.filter((e) => e.folderId && ids.has(e.folderId)).length)
    }
    return m
  }, [active, folders])

  const visible = useMemo(() => {
    const scope = filter.kind === 'folder' ? descendants(folders, filter.id) : null
    return entries.filter((e) => {
      if ((filter.kind === 'archive') !== Boolean(e.archived)) return false
      if (filter.kind === 'favorites' && !e.favorite) return false
      if (filter.kind === 'collection' && sharedOf(e)?.collectionId !== filter.id) return false
      if (filter.kind === 'health') {
        const found = health.issues.get(e.id)
        // "All issues" is what the sidebar counts: something to fix. A login
        // that only could use a one-time code is under its own chip.
        if (!found || (filter.issue ? !found.includes(filter.issue) : !found.some((i) => i !== 'twofactor'))) return false
      }
      if (filter.kind === 'type' && e.type !== filter.type) return false
      if (filter.kind === 'template' && e.template !== filter.id) return false
      if (filter.kind === 'unfiled' && (inFolder(e) || sharedOf(e))) return false
      if (scope && !(e.folderId && scope.has(e.folderId))) return false
      return matches(e, query, folderPath(folders, inFolder(e)))
    }).sort(sorter(view.listSort))
  }, [entries, folders, filter, query, folderIds, health, view.listSort])
  keyState.current = { mode, dialog, picked, selectedId, visible }

  const selected = entries.find((e) => e.id === selectedId) ?? null

  // Large vaults: draw the first rows at once and the rest as the list is
  // scrolled, instead of putting thousands of rows in the page on unlock.
  const PAGE = 150
  const [shown, setShown] = useState(PAGE)
  const moreRef = useRef<HTMLLIElement>(null)
  useEffect(() => { setShown(PAGE) }, [filter, query])
  useEffect(() => {
    const el = moreRef.current
    if (!el) return
    const io = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) setShown((n) => n + PAGE * 2) }, { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [shown, visible.length])
  // A selected item beyond the drawn rows is still drawn.
  useEffect(() => {
    if (!selectedId) return
    const i = visible.findIndex((e) => e.id === selectedId)
    if (i >= shown) setShown(i + PAGE)
  }, [selectedId, visible])

  const quickSave = useRef(false)
  const edit = (e: Decrypted) => setMode({ kind: 'edit', draft: withTypeDefaults(contentOf(e)), id: e.id, base: e.updatedAt, ...(sharedOf(e) ? { collectionId: sharedOf(e)!.collectionId } : {}) })

  // The item being edited, as it is now, when saving found it had changed.
  const newest = mode.kind === 'edit' && mode.stale ? entries.find((e) => e.id === mode.id) ?? null : null
  const changes = newest && mode.kind === 'edit' ? changedFields(mode.draft, withTypeDefaults(contentOf(newest))) : []
  const unseen = mode.kind === 'edit' && !!newest && newest.updatedAt === mode.base && !changes.length
  const staleNotice = mode.kind !== 'edit' || !mode.stale ? null : (
    <div className="editor-notice alert alert-warn" role="alert"><IconAlert size={16} /><div>
      {!newest ? <p><strong>This item was deleted while you were editing it.</strong> What you typed is still here: save it as a new item, or leave it deleted.{mode.draft.attachments?.length ? ' Its attached files are gone.' : ''}</p>
        : unseen ? <p><strong>Not saved.</strong> The newest version could not be read. What you typed is still here; try again in a moment.</p>
        : !changes.length ? <p><strong>Not saved yet.</strong> The item was stored again meanwhile, with nothing changed in it. What you typed is still here: press Save again.</p>
        : <p><strong>{mode.collectionId ? 'Someone else changed this item' : 'This item was changed on another device'} while you were editing it.</strong> Changed there: {changes.join(', ')}. {mode.collectionId ? 'Saving yours replaces their version, and theirs is not kept.' : 'Saving yours replaces that version, which stays in the item’s history.'}</p>}
      {!newest || changes.length ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setMode({ kind: 'view' }); setSelectedId(newest?.id ?? null) }}>{newest ? 'Drop mine and show the new one' : 'Leave it deleted'}</button> : null}
    </div></div>
  )
  const leavingNotice = !leaving ? null : (
    <div className="editor-notice alert alert-warn" role="alert"><IconAlert size={16} /><div>
      <p><strong>You have changes that are not saved.</strong></p>
      <button type="button" id="editor-keep" className="btn btn-secondary btn-sm" onClick={() => setLeaving(null)}>Keep editing</button>
      <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => { const go = leaving; onDirty(false); setMode({ kind: 'view' }); setFormNo((n) => n + 1); go() }}>Discard changes</button>
    </div></div>
  )

  /** A change made outside the editor (a star, the archive, a move) that could
   *  not be saved. One made from an old copy is never forced through. */
  const explain = (err: unknown, otherwise: string) => changedElsewhere(err)
    ? 'This item was changed on another device, so nothing was changed here. The newest version is shown now; try again.'
    : err instanceof Error ? err.message : otherwise

  async function save(content: EntryContent, id?: string, collectionId?: string): Promise<boolean> {
    const editing = mode.kind === 'edit'
    // A star pressed twice: the second press waits for the first to be stored.
    if (!editing) { if (quickSave.current) return false; quickSave.current = true }
    try {
      const target = collectionId ?? sharedOf(entries.find((e) => e.id === id))?.collectionId
      // Deleted meanwhile: what was typed becomes a new item.
      if (mode.kind === 'edit' && mode.stale && !newest) { id = undefined; content = { ...content, attachments: [] } }
      // Asked to save over a newer version: from that one, now that it was seen.
      const base = mode.kind === 'edit' && id ? (newest?.updatedAt ?? mode.base) : undefined
      const entryId = target ? await teams.saveShared(target, content, id, base) : await vault.saveEntry(content, id, { vaultId: mode.kind === 'edit' ? mode.vaultId : undefined, base })
      setSelectedId(entryId)
      setMode({ kind: 'view' })
      return true
    } catch (err) {
      if (editing && id && err instanceof ApiError && err.status === 409) { setMode((m) => (m.kind === 'edit' ? { ...m, stale: true } : m)); return false }
      toast(explain(err, 'Could not save.'), 'error')
      return false
    } finally { if (!editing) quickSave.current = false }
  }

  async function remove(id: string) {
    try {
      const sh = sharedOf(entries.find((e) => e.id === id))
      if (sh) await teams.deleteShared(sh.collectionId, id)
      else {
        const files = (entries.find((e) => e.id === id)?.attachments ?? []).map((a) => a.id)
        await vault.deleteEntry(id)
        void deleteAttachments(files)
      }
      setSelectedId(null)
      setMode({ kind: 'view' })
      toast('Entry deleted')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete.', 'error')
    }
  }

  /** Sharing an item moves it: re-encrypted under the collection key, then
   *  removed from the personal vault — an item lives in one place (0009). */
  async function moveToCollection(entry: Decrypted, collectionId: string) {
    if (entry.attachments?.length) { toast('Remove its attachments first: attached files stay in your own vault and cannot be shared yet.', 'error'); return }
    try {
      const { folderId: _f, ...content } = contentOf(entry)
      const id = await teams.saveShared(collectionId, content)
      await vault.deleteEntry(entry.id)
      if (entry.favorite) await starShared(id, true).catch(() => {})
      setSelectedId(id)
      toast(`Moved to ${openCollections.find((c) => c.id === collectionId)?.name ?? 'the collection'}`)
    } catch (err) { toast(err instanceof Error ? err.message : 'Could not move it.', 'error') }
  }

  async function moveToVault(entry: SharedEntry) {
    try {
      const id = await vault.saveEntry(contentOf(entry))
      await teams.deleteShared(entry.collectionId, entry.id)
      setSelectedId(id)
      toast('Moved to your vault')
    } catch (err) { toast(err instanceof Error ? err.message : 'Could not move it.', 'error') }
  }

  // ── Bulk actions (E5): personal items only; shared ones belong to a collection.
  const pickable = (e: Decrypted) => !sharedOf(e) && !e.unreadable
  const pickedItems = picked ? vault.entries.filter((e) => picked.has(e.id) && pickable(e)) : []
  function togglePick(id: string) {
    setPicked((p) => { const n = new Set(p ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }
  async function bulk(change: (c: EntryContent) => EntryContent, done: (n: number) => string) {
    setBulkBusy(true)
    try {
      for (const e of pickedItems) await vault.saveEntry(change(contentOf(e)), e.id, { reload: false })
      await vault.load()
      toast(done(pickedItems.length))
      setPicked(null)
    } catch (err) {
      toast(changedElsewhere(err) ? 'One of them was changed on another device, so it and the ones after it were left as they are. Try again.' : err instanceof Error ? err.message : 'Could not change them all.', 'error')
      await vault.load()
    } finally { setBulkBusy(false); setBulkConfirm(false) }
  }
  async function bulkDelete() {
    setBulkBusy(true)
    try {
      const token = await session.token()
      for (const e of pickedItems) {
        await api.deleteEntry(token, e.id)
        // Its files go with it, as when one item is deleted; left behind, they
        // would fill the account's file space with nothing able to remove them.
        void deleteAttachments((e.attachments ?? []).map((a) => a.id)).catch(() => {})
      }
      if (selectedId && picked?.has(selectedId)) setSelectedId(null)
      toast(`${pickedItems.length} ${pickedItems.length === 1 ? 'item' : 'items'} deleted`)
      setPicked(null)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete them all.', 'error')
    } finally { await vault.load(); setBulkBusy(false); setBulkConfirm(false) }
  }
  const plural = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`
  async function bulkMoveVault(to: string | undefined) {
    setBulkBusy(true)
    try {
      for (const e of pickedItems) await vault.moveEntry(e.id, to, { reload: false })
      toast(`${plural(pickedItems.length)} moved to ${vaultName(to)}`)
      setPicked(null)
    } catch (err) {
      toast(changedElsewhere(err) ? 'One of them was changed on another device, so it and the ones after it were not moved. Try again.' : err instanceof Error ? err.message : 'Could not move them all.', 'error')
    } finally { await vault.load(); setBulkBusy(false) }
  }

  /** From the search box (Enter, Shift+Enter): the first item it found. */
  const firstFound = () => visible.find((e) => !e.unreadable)
  function copyPassword(item: Decrypted) {
    if (!item.password) { toast(`${item.name || 'That item'} has no password`, 'error'); return }
    if (sharedOf(item)?.hidePasswords) { toast('Hidden by your organization’s policy', 'error'); return }
    void copySecret(item.password).then(() => {
      toast(`Password for ${item.name || 'Untitled'} copied`)
      const sh = sharedOf(item)
      if (sh) void session.token().then((t) => api.orgs.report(t, sh.orgId, 'copy', sh.collectionId, sh.id)).catch(() => {})
    }, () => toast('The browser refused clipboard access', 'error'))
  }

  function startNew() { leave(openNew) }
  function openNew() {
    const type = (filter.kind === 'type' ? filter.type : 'login') as EntryType
    setSelectedId(null)
    const collectionId = filter.kind === 'collection' && canEdit(openCollections.find((c) => c.id === filter.id)?.permission) ? filter.id : undefined
    // The open folder, else the person's default folder (F6) if it still exists.
    const fallback = folders.some((f) => f.id === view.defaultFolderId) ? view.defaultFolderId : undefined
    const blankDraft = emptyEntry(type, filter.kind === 'folder' ? filter.id : collectionId ? undefined : fallback)
    // Under one of the person's templates, a new item starts from it.
    const tpl = filter.kind === 'template' ? view.templates.find((x) => x.id === filter.id) : undefined
    // Inside one vault, a new item goes there.
    setMode({ kind: 'edit', draft: tpl ? applyTemplate(blankDraft, tpl) : blankDraft, ...(collectionId ? { collectionId } : scope ? { vaultId: scope } : {}) })
  }

  const title = filter.kind === 'all' ? t('All items') : filter.kind === 'favorites' ? t('Favorites') : filter.kind === 'archive' ? t('Archive')
    : filter.kind === 'health' ? t('Password health')
    : filter.kind === 'collection' ? (() => { const c = openCollections.find((x) => x.id === filter.id); return c ? (c.direct ? c.name : `${c.orgName} / ${c.name}`) : 'Collection' })()
    : filter.kind === 'unfiled' ? t('No folder') : filter.kind === 'type' ? t(typeInfo(filter.type as EntryType).plural)
    : filter.kind === 'template' ? (view.templates.find((x) => x.id === filter.id)?.name ?? 'Template')
    : folderPath(folders, filter.id) || 'Folder'
  const paneOpen = mode.kind === 'edit' || selected !== null || dialog !== null
  const chips: { f: Filter; label: string }[] = [
    { f: { kind: 'all' }, label: t('All') }, { f: { kind: 'favorites' }, label: t('Favorites') },
    ...folders.filter((x) => !x.parentId).map((x) => ({ f: { kind: 'folder', id: x.id } as Filter, label: x.name })),
    ...TYPES.filter((ty) => entries.some((e) => e.type === ty.type) || (filter.kind === 'type' && filter.type === ty.type))
      .map((ty) => ({ f: { kind: 'type', type: ty.type } as Filter, label: t(ty.plural) })),
    { f: { kind: 'archive' }, label: t('Archive') },
  ]
  const chipStrip = useRef<HTMLDivElement>(null)
  useScrollEdges(chipStrip, [chips.length, phone, paneOpen])

  // A folder or vault with nothing in it says so, and how to fill it.
  const emptyPlace = query.trim() ? undefined
    : filter.kind === 'folder' && !entries.some((e) => e.folderId === filter.id) ? { kind: 'folder' as const, name: folderPath(folders, filter.id) || 'Folder' }
    : filter.kind === 'all' && scopeName !== undefined ? { kind: 'vault' as const, name: scopeName }
    : undefined
  const close = () => setDialog(null)
  // Two vaults of one name, or one called Personal beside Personal, could not
  // be told apart in the sidebar or on an item.
  const folderNameFree = (name: string, parentId: string | undefined, except?: string) => {
    const n = name.trim().toLowerCase()
    if (folders.some((f) => f.id !== except && (f.parentId ?? '') === (parentId ?? '') && f.name.trim().toLowerCase() === n)) throw new Error(parentId ? 'A folder with that name is already in this one.' : 'A folder with that name already exists.')
  }
  const vaultNameFree = (name: string, except?: string) => {
    const n = name.trim().toLowerCase()
    if (n === PERSONAL.toLowerCase() || vault.vaults.some((v) => v.id !== except && v.name.trim().toLowerCase() === n)) throw new Error('A vault with that name already exists.')
  }
  // Naming or deleting a folder or a vault: a step in the detail pane.
  const step = !dialog ? null
    : dialog.kind === 'new' ? (
      <NameStep key={`new-${dialog.parentId ?? ''}`} title={dialog.parentId ? 'New folder inside' : 'New folder'}
                {...(dialog.parentId ? { parentPath: folderPath(folders, dialog.parentId) } : {})} onCancel={close}
                onSave={async (name) => {
                  folderNameFree(name, dialog.parentId)
                  const id = await vault.saveFolder({ name, ...(dialog.parentId ? { parentId: dialog.parentId } : {}) })
                  close(); setFilter({ kind: 'folder', id }); toast('Folder created')
                }} />
    ) : dialog.kind === 'rename' ? (
      <NameStep key={`rename-${dialog.folder.id}`} title="Rename folder" initial={dialog.folder.name} onCancel={close}
                onSave={async (name) => {
                  folderNameFree(name, dialog.folder.parentId, dialog.folder.id)
                  const { id, ...content } = dialog.folder
                  await vault.saveFolder({ ...content, name }, id)
                  close(); toast('Folder renamed')
                }} />
    ) : dialog.kind === 'delete' ? (
      <DeleteStep key={`delete-${dialog.folder.id}`} title={`Delete “${dialog.folder.name}”?`} submit="Delete folder" onCancel={close}
                  onDelete={async () => {
                    await vault.deleteFolder(dialog.folder.id)
                    if (filter.kind === 'folder' && filter.id === dialog.folder.id) setFilter({ kind: 'all' })
                    close(); toast('Folder deleted; its contents moved up')
                  }}>
        {dialog.folder.parentId ? `Its items and subfolders move up to “${folderPath(folders, dialog.folder.parentId)}”.` : 'Its subfolders move to the top level, and its items to “No folder”.'} Nothing inside is deleted.
      </DeleteStep>
    ) : dialog.kind === 'shortcuts' ? (
      <ShortcutsPane onClose={close} />
    ) : dialog.kind === 'vault-new' ? (
      <NameStep key="vault-new" title="New vault" label="Vault name" onCancel={close}
                onSave={async (name) => {
                  vaultNameFree(name)
                  const id = await vault.createVault({ name })
                  close(); setScope(id); setSelectedId(null); toast(`Vault “${name}” created`)
                }} />
    ) : dialog.kind === 'vault-rename' ? (
      <NameStep key={`vault-rename-${dialog.id}`} title="Rename vault" label="Vault name" initial={dialog.name} onCancel={close}
                onSave={async (name) => { vaultNameFree(name, dialog.id); await vault.renameVault(dialog.id, { name }); close(); toast('Vault renamed') }} />
    ) : (
      <DeleteStep key={`vault-delete-${dialog.id}`} title={`Delete the vault “${dialog.name}”?`} submit="Delete vault" onCancel={close}
                  onDelete={async () => {
                    await vault.deleteVault(dialog.id)
                    if (scope === dialog.id) setScope(null)
                    close(); toast('Vault deleted')
                  }}>
        {(vaultCounts.get(dialog.id) ?? 0) ? `Its ${plural(vault.entries.filter((e) => e.vaultId === dialog.id).length)} move to ${PERSONAL} first, re-encrypted with its key.` : 'It is empty.'} Nothing is deleted but the vault.
      </DeleteStep>
    )

  return (
    <Shell
      state={state}
      center={
        <div className="search">
          <IconSearch size={16} />
          <input ref={searchRef} type="search" placeholder={t('Search vault')} aria-label={t('Search vault')}
                 value={query} onChange={(e) => {
                   setQuery(e.target.value); setBrowsing(false)
                   // One pane at a time on a phone: the results are behind an open item.
                   if (phone && mode.kind === 'view') setSelectedId(null)
                 }}
                 onKeyDown={(e) => {
                   if (e.key === 'Enter' && query.trim()) {
                     e.preventDefault()
                     const top = firstFound()
                     if (!top) return
                     if (e.shiftKey) copyPassword(top)
                     else leave(() => { setSelectedId(top.id); setMode({ kind: 'view' }) })
                   } else if (e.key === 'ArrowDown') {
                     const row = document.querySelector<HTMLButtonElement>('.rows .row-item')
                     if (row) { e.preventDefault(); row.focus() }
                   } else if (e.key === 'Escape') {
                     if (query) { e.preventDefault(); setQuery('') } else e.currentTarget.blur()
                   }
                 }} />
          <kbd title="Ctrl K or /">/</kbd>
        </div>
      }
      actions={<button className="btn btn-primary" onClick={startNew}><IconPlus size={16} /><span className="hide-sm">{t('New item')}</span></button>}
    >
      <div className={`layout ${paneOpen ? 'pane-open' : ''} ${browsing ? 'browse-open' : ''}`}>
        <Sidebar filter={filter} setFilter={(f) => { setFilter(f); if (browsing) stopBrowsing() }} onBack={browsing ? stopBrowsing : undefined} counts={counts} folders={folders} folderCounts={folderCounts}
                 vaults={vault.vaults.map((v) => ({ id: v.id, name: v.name }))} scope={scope} setScope={(sc) => leave(() => { setScope(sc); if (browsing) stopBrowsing(); setSelectedId(null); setMode({ kind: 'view' }) })} vaultCounts={vaultCounts}
                 onNewVault={() => setDialog({ kind: 'vault-new' })}
                 onRenameVault={(id, name) => setDialog({ kind: 'vault-rename', id, name })}
                 onDeleteVault={(id, name) => setDialog({ kind: 'vault-delete', id, name })}
                 collections={openCollections.map((c) => ({ id: c.id, label: c.name, group: c.orgName }))}
                 onNewFolder={(parentId) => setDialog({ kind: 'new', ...(parentId ? { parentId } : {}) })}
                 onRenameFolder={(folder) => setDialog({ kind: 'rename', folder })}
                 onDeleteFolder={(folder) => setDialog({ kind: 'delete', folder })} />

        <section className="list" aria-label={title}>
          <div className="list-head">
            <h1 className="truncate">{title}</h1>
            {unread ? null : <span className="muted">{visible.length}</span>}
            <div className="list-tools">
              <select aria-label={t('Sort by')} className="select-sm" value={view.listSort} onChange={(e) => void prefs.save(state.vaultKey, { listSort: e.target.value as ListSort })}>
                <option value="name">{t('Name')}</option>
                <option value="updated">{t('Recently changed')}</option>
                <option value="type">{t('Type')}</option>
              </select>
              <button className="icon-btn" aria-pressed={view.density === 'compact'} title={view.density === 'compact' ? 'Comfortable rows' : 'Compact rows'}
                      aria-label={t('Compact rows')} onClick={() => void prefs.save(state.vaultKey, { density: view.density === 'compact' ? 'comfortable' : 'compact' })}>
                <IconRows size={16} />
              </button>
              <button className={`btn btn-ghost btn-sm ${picked ? 'btn-pressed' : ''}`} aria-pressed={!!picked} onClick={() => { setPicked(picked ? null : new Set()); setBulkConfirm(false) }}>
                {picked ? 'Done' : 'Select'}
              </button>
            </div>
          </div>
          {vault.travel.on ? (
            <p className="travel-banner" role="status"><IconGlobe size={14} /><span><strong>Travel mode is on.</strong> Only vaults safe for travel are here.</span> <Link to={href({ name: 'settings', tab: 'security' })} className="link">Change</Link></p>
          ) : null}
          {picked ? (
            <div className="bulk-bar" role="toolbar" aria-label="Selected items">
              <label className="check bulk-all">
                <input type="checkbox" aria-label="Select all shown"
                       checked={visible.filter(pickable).length > 0 && visible.filter(pickable).every((e) => picked.has(e.id))}
                       onChange={(e) => setPicked(e.target.checked ? new Set(visible.filter(pickable).map((x) => x.id)) : new Set())} />
                <span>{pickedItems.length ? `${pickedItems.length} selected` : 'Select items'}</span>
              </label>
              {bulkConfirm ? (
                <span className="bulk-actions">
                  <span className="small"><strong>Delete {plural(pickedItems.length)}?</strong> This cannot be undone.</span>
                  <button className="btn btn-secondary btn-sm" onClick={() => setBulkConfirm(false)}>Cancel</button>
                  <button className="btn btn-danger btn-sm" disabled={bulkBusy} onClick={() => void bulkDelete()}>Delete permanently</button>
                </span>
              ) : (
                <span className="bulk-actions">
                  <button className="btn btn-secondary btn-sm" disabled={!pickedItems.length || bulkBusy}
                          onClick={() => void bulk((c) => ({ ...c, favorite: !pickedItems.every((e) => e.favorite) }), (n) => pickedItems.every((e) => e.favorite) ? `${plural(n)} removed from favorites` : `${plural(n)} added to favorites`)}>
                    <IconStar size={14} />{pickedItems.length && pickedItems.every((e) => e.favorite) ? 'Unfavorite' : 'Favorite'}
                  </button>
                  <select aria-label="Move to folder" className="select-sm" disabled={!pickedItems.length || bulkBusy} value=""
                          onChange={(e) => {
                            const to = e.target.value
                            if (!to) return
                            const name = to === '-' ? 'No folder' : folderPath(folders, to)
                            void bulk((c) => { const { folderId: _f, ...rest } = c; return to === '-' ? rest : { ...rest, folderId: to } }, (n) => `${plural(n)} moved to ${name}`)
                          }}>
                    <option value="">Move to…</option>
                    <option value="-">No folder</option>
                    {flattenTree(folderTree(folders)).map((n) => <option key={n.folder.id} value={n.folder.id}>{'\u00a0\u00a0'.repeat(n.depth)}{n.folder.name}</option>)}
                  </select>
                  {vault.vaults.length ? (
                    <select aria-label="Move to vault" className="select-sm" disabled={!pickedItems.length || bulkBusy} value=""
                            onChange={(e) => { const to = e.target.value; if (to) void bulkMoveVault(to === '-' ? undefined : to) }}>
                      <option value="">Move to vault…</option>
                      <option value="-">{PERSONAL}</option>
                      {vault.vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                    </select>
                  ) : null}
                  <button className="btn btn-secondary btn-sm" disabled={!pickedItems.length || bulkBusy}
                          onClick={() => void bulk((c) => { const { archived: _a, ...rest } = c; return filter.kind === 'archive' ? rest : { ...rest, archived: true } }, (n) => filter.kind === 'archive' ? `${plural(n)} restored` : `${plural(n)} archived`)}>
                    <IconInbox size={14} />{filter.kind === 'archive' ? 'Restore' : 'Archive'}
                  </button>
                  <button className="btn btn-danger-ghost btn-sm" disabled={!pickedItems.length || bulkBusy} onClick={() => setBulkConfirm(true)}><IconTrash size={14} />Delete</button>
                </span>
              )}
            </div>
          ) : null}
          {filter.kind === 'health' ? (
            <div className="health-summary">
              {health.checked ? (
                <div className={`health-score ${health.score >= 80 ? 'is-good' : health.score >= 50 ? 'is-fair' : 'is-poor'}`} role="img" aria-label={`Score ${health.score} out of 100`} title={`${health.score} out of 100`}>
                  <strong>{health.score}</strong><span>/ 100</span>
                </div>
              ) : <div className="health-score" aria-label="No score yet"><strong aria-hidden="true">–</strong></div>}
              <div className="health-text">
                <span className="small">{health.checked ? `${health.checked - health.failing} of ${health.checked} passwords have no issues` : 'No passwords to check yet'}</span>
                <div className="health-chips">
                  <button className={`chip ${!filter.issue ? 'chip-active' : ''}`} onClick={() => setFilter({ kind: 'health' })}>All issues</button>
                  {/* A filter with nothing in it is left out, unless it is the one in use (A7). */}
                  {ISSUES.filter(({ issue }) => health.counts[issue] || filter.issue === issue).map(({ issue, label }) => (
                    <button key={issue} className={`chip ${filter.issue === issue ? 'chip-active' : ''}`}
                            onClick={() => setFilter({ kind: 'health', issue })}>{label} <span className="chip-count">{health.counts[issue]}</span></button>
                  ))}
                </div>
                {instance?.breachCheck && health.checked ? (
                  <div className="breach-line">
                    {breachProgress ? <span className="small muted" role="status">{breachProgress}</span>
                      : breaches ? <span className="small" role="status">{health.counts.breached ? `${health.counts.breached} ${health.counts.breached === 1 ? 'password was' : 'passwords were'} found in known breaches.` : 'No password was found in known breaches.'}</span>
                      : <button className="btn btn-secondary btn-sm" onClick={() => void runBreachCheck()}>Check for breaches</button>}
                    <span className="hint">Only the first 5 characters of each password&apos;s SHA-1 hash are sent, through this server, to Have I Been Pwned. Your passwords never leave this browser.</span>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="filter-chips" ref={chipStrip}>
            <button ref={browseRef} type="button" className="chip chip-browse" onClick={() => setBrowsing(true)}><IconFolder size={14} />{t('Browse')}</button>
            {chips.map(({ f, label }) => (
              <button key={JSON.stringify(f)} className={`chip ${sameFilter(filter, f) ? 'chip-active' : ''}`} onClick={() => setFilter(f)}>{label}</button>
            ))}
          </div>

          {vault.error ? <LoadFailed error={unread ? `Your vault could not be loaded. ${vault.error}` : vault.error} onRetry={vault.retry} />
            : teams.error ? <LoadFailed error={`Shared items could not be loaded. ${teams.error}`} onRetry={teams.load} /> : null}
          {state.policyGap ? <p className="alert alert-warn list-alert" data-testid="server-policy-gap"><IconAlert size={16} /><span>{state.policyGap} <Link to="/app/settings/security">Open Security</Link></span></p> : null}
          <MemberOnboarding teams={teams} />
          {teams.orgs.filter((o) => o.policyGap).map((o) => <p key={o.id} className="alert alert-warn list-alert"><IconAlert size={16} />{o.name}: {o.policyGap}</p>)}

          {vault.loading ? (
            <div className="skeletons">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton" />)}</div>
          ) : unread ? null : visible.length === 0 && filter.kind === 'health' ? (
            <div className="empty"><div className="empty-icon"><IconShield size={28} /></div><h3>{health.checked ? 'No issues' : 'Nothing to check'}</h3>
              <p>{health.checked ? 'Every password here is unique, strong, recent and used over https, and nothing has expired or expires soon.' : 'Passwords of logins, Wi-Fi, databases and servers are checked once you add some; cards and documents for expiry.'}</p>
              {!filter.issue && health.counts.twofactor ? <button className="btn btn-secondary" onClick={() => setFilter({ kind: 'health', issue: 'twofactor' })}>{health.counts.twofactor} {health.counts.twofactor === 1 ? 'login' : 'logins'} could use one-time codes</button> : null}</div>
          ) : visible.length === 0 && filter.kind === 'archive' ? (
            <div className="empty"><div className="empty-icon"><IconInbox size={28} /></div><h3>Nothing archived</h3>
              <p>Archive an item you no longer use but want to keep: it leaves your lists, search and health check until you restore it.</p></div>
          ) : visible.length === 0 ? (
            <EmptyState hasEntries={anyItems} onNew={startNew} filtered={filter.kind !== 'all' || !!query.trim()}
                        onShowAll={() => { setFilter({ kind: 'all' }); setQuery('') }} place={emptyPlace} />
          ) : (
            <ul className={`rows ${view.density === 'compact' ? 'rows-compact' : ''}`}>
              {visible.slice(0, shown).map((e) => (
                <li key={e.id} data-row={e.id} className={picked ? 'row-pickable' : ''}>
                  {picked ? (
                    <input type="checkbox" className="row-pick" aria-label={`Select ${e.name || 'Untitled'}`} disabled={!pickable(e)}
                           title={pickable(e) ? undefined : 'Shared items are changed in their collection'}
                           checked={picked.has(e.id)} onChange={() => togglePick(e.id)} />
                  ) : null}
                  <button className={`row-item ${e.id === selectedId ? 'row-active' : ''} ${picked?.has(e.id) ? 'row-picked' : ''}`}
                          onClick={() => { if (picked) { if (pickable(e)) togglePick(e.id); return } leave(() => { setSelectedId(e.id); setMode({ kind: 'view' }) }) }}>
                    <Monogram name={e.name} url={e.url} />
                    <span className="row-text">
                      <span className="row-name"><span className="row-title">{e.name || 'Untitled'}</span>{e.favorite ? <span className="row-star"><IconStar size={12} filled /></span> : null}</span>
                      <span className="row-meta">{e.unreadable ? 'This entry could not be decrypted' : filter.kind === 'health'
                        ? (health.issues.get(e.id) ?? []).map((i) => ISSUES.find((x) => x.issue === i)!.label).join(' · ')
                        : subtitle(e)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {visible.length > shown ? <li ref={moreRef} className="rows-more" aria-hidden="true" /> : null}
            </ul>
          )}
        </section>

        <section className="pane" aria-label="Details">
          {/* An item being edited stays below the step, so nothing typed is lost. */}
          {step}
          {step && mode.kind !== 'edit' ? null : mode.kind === 'edit' ? (
            <EntryForm key={`${mode.id ?? 'new'}-${formNo}`} initial={mode.draft} id={mode.id} folders={folders}
                       shared={!!(mode.collectionId ?? sharedOf(entries.find((e) => e.id === mode.id)))}
                       vaultChoice={!mode.id && !mode.collectionId && vault.vaults.length ? {
                         value: mode.vaultId ?? '', options: [{ id: '', name: PERSONAL }, ...vault.vaults.map((v) => ({ id: v.id, name: v.name }))],
                         onChange: (v: string) => setMode({ ...mode, ...(v ? { vaultId: v } : { vaultId: undefined }) } as Mode),
                       } : undefined}
                       candidates={samePlace(mode.id ? placeOf(entries.find((e) => e.id === mode.id)) : mode.collectionId ?? '').filter((e) => !e.archived)
                         .map((e) => ({ id: e.id, name: e.name, type: e.type, username: e.username, url: e.url }))}
                       notice={leavingNotice ?? staleNotice} saveLabel={!mode.stale ? 'Save' : !newest ? 'Save as a new item' : changes.length ? 'Save mine instead' : 'Save'} onDirty={onDirty}
                       onCancel={() => setMode({ kind: 'view' })} onSave={(c, id) => save(c, id, mode.collectionId)} />
          ) : selected ? (
            <EntryDetail key={selected.id} entry={selected} folders={folders}
                         related={relatedItems(selected.id, samePlace(placeOf(selected)))}
                         {...(!sharedOf(selected) && vault.vaults.length ? {
                           vaultName: vaultName(selected.vaultId),
                           vaultTargets: [{ id: '', name: PERSONAL }, ...vault.vaults.map((v) => ({ id: v.id, name: v.name }))].filter((v) => v.id !== (selected.vaultId ?? '')),
                           onMoveVault: async (to: string) => {
                             try { await vault.moveEntry(selected.id, to || undefined); toast(`Moved to ${vaultName(to || undefined)}`) }
                             catch (err) { toast(explain(err, 'Could not move it.'), 'error') }
                           },
                         } : {})} onOpenItem={(rid) => { setSelectedId(rid); setMode({ kind: 'view' }) }}
                         issues={health.issues.get(selected.id) ?? []} vaultKey={sharedOf(selected) || state.shareLinks?.allowed === false ? undefined : state.vaultKey} linkMaxDays={state.shareLinks?.maxDays ?? 30}
                         shared={(() => { const sh = sharedOf(selected); const c = sh && openCollections.find((x) => x.id === sh.collectionId); return sh && c ? {
                           where: (c.direct ? c.name : `${c.orgName} / ${c.name}`), permission: sh.permission, hidePasswords: sh.hidePasswords, sensitive: !!sh.sensitive,
                           // Taking an item out of the organization is an export (2b).
                           canExport: sh.rights ? sh.rights.export : sh.permission !== 'view',
                           ...(sh.permission === 'manage' ? { onSensitive: async (v: boolean) => {
                             try { await api.orgs.setSensitive(await session.token(), sh.orgId, sh.collectionId, sh.id, v); await teams.load(); toast(v ? 'Marked sensitive: admins are told when it is opened' : 'No longer sensitive') }
                             catch (err) { toast(err instanceof Error ? err.message : 'Could not change it.', 'error') }
                           } } : {}),
                         } : null })()}
                         shareTargets={sharedOf(selected) ? [] : openCollections.filter((c) => canEdit(c.permission)).map((c) => ({ id: c.id, label: (c.direct ? c.name : `${c.orgName} / ${c.name}`) }))}
                         onShare={(collectionId) => void moveToCollection(selected, collectionId)}
                         onShareWithPerson={sharedOf(selected) || !features.organizations ? undefined : async (email) => {
                           if (selected.attachments?.length) { toast('Remove its attachments first: attached files stay in your own vault and cannot be shared yet.', 'error'); return }
                           try {
                             const r = await teams.shareWithPerson(email, contentOf(selected))
                             await vault.deleteEntry(selected.id)
                             if (selected.favorite) await starShared(r.itemId, true).catch(() => {})
                             setSelectedId(r.itemId)
                             toast(r.waiting ? `Shared. ${email} can open it after they accept and you confirm their fingerprint in Organizations.` : `Shared with ${email}`)
                           } catch (err) { toast(err instanceof Error ? err.message : 'Could not share it.', 'error') }
                         }}
                         onUnshare={() => { const sh = sharedOf(selected); if (sh) void moveToVault(sh) }}
                         onAudit={(action) => { const sh = sharedOf(selected); if (sh) void session.token().then((t) => api.orgs.report(t, sh.orgId, action, sh.collectionId, sh.id)).catch(() => {}) }}
                         onBack={() => setSelectedId(null)}
                         onEdit={() => edit(selected)}
                         onToggleFavorite={() => {
                           if (!sharedOf(selected)) { void save({ ...contentOf(selected), favorite: !selected.favorite }, selected.id); return }
                           void starShared(selected.id, !selected.favorite).catch(() => toast('Could not save the star. Try again.', 'error'))
                         }}
                         onToggleArchive={sharedOf(selected) ? undefined : () => {
                           const archived = !selected.archived
                           const { archived: _a, ...rest } = contentOf(selected)
                           void save(archived ? { ...rest, archived: true } : rest, selected.id).then((ok) => { if (!ok) return; toast(archived ? 'Archived' : 'Restored from the archive'); setSelectedId(null) })
                         }}
                         onDelete={() => remove(selected.id)}
                         loadHistory={() => vault.history(selected.id)}
                         onRestore={async (content) => { await vault.saveEntry(restoredVersion(content, contentOf(selected)), selected.id) }} />
          ) : unread ? (
            <div className="pane-empty"><IconAlert size={40} /><h2>Your items are not shown</h2><p>The vault could not be read from the server. They appear here as soon as it answers.</p></div>
          ) : (
            state.userId ? <VaultHome userId={state.userId} entries={active} anyItems={anyItems} {...(scopeName !== undefined ? { place: scopeName } : {})} health={health} sharedCount={active.filter((e) => !!sharedOf(e)).length}
                                       onOpen={(id) => { setSelectedId(id); setMode({ kind: 'view' }) }} onNew={startNew} onReview={() => setFilter({ kind: 'health' })} onTwoFactor={() => setFilter({ kind: 'health', issue: 'twofactor' })}
                                       healthOpen={filter.kind === 'health'} onAll={() => setFilter({ kind: 'all' })} onFavorites={() => setFilter({ kind: 'favorites' })}
                                       {...(phone ? {} : { onShortcuts: () => setDialog({ kind: 'shortcuts' }) })} /> : null
          )}
        </section>
      </div>

    </Shell>
  )
}

/** The stored content of an entry, personal or shared: without the fields
 *  this client adds to know where a shared item lives. */
/** The list's order (E6). Name is the default; updated puts the newest
 *  first; type groups items by kind, then name. */
function sorter(by: ListSort): (a: Decrypted, b: Decrypted) => number {
  if (by === 'updated') return (a, b) => b.updatedAt.localeCompare(a.updatedAt) || byName(a, b)
  if (by === 'type') return (a, b) => typeInfo(a.type).label.localeCompare(typeInfo(b.type).label) || byName(a, b)
  return byName
}

function contentOf(e: Decrypted): EntryContent {
  // Everything the app adds about where an item sits stays out of what is sealed.
  const { orgId: _o, collectionId: _c, permission: _p, hidePasswords: _h, exposed: _x, sensitive: _s, rights: _r, ...rest } = e as SharedEntry
  return stripMeta(rest as Decrypted)
}

/** Older entries predate type fields; give the editor an object to write into. */
function withTypeDefaults(c: EntryContent): EntryContent {
  return { ...c, fields: c.fields ?? {}, customFields: c.customFields ?? [], tags: c.tags ?? [], type: typeSpec(c.type).type as EntryType }
}

function EmptyState({ hasEntries, onNew, filtered = false, onShowAll, place }: {
  hasEntries: boolean; onNew: () => void; filtered?: boolean; onShowAll?: () => void
  /** A folder or vault with nothing in it yet: not a search that found nothing. */
  place?: { kind: 'folder' | 'vault'; name: string } | undefined
}) {
  return (
    <div className="empty">
      <div className="empty-icon"><IconShield size={28} /></div>
      {place ? (
        <><h3>{place.kind === 'folder' ? `“${place.name}” is empty` : `The vault “${place.name}” is empty`}</h3>
          <p>{place.kind === 'folder'
            ? 'A new item made here goes into this folder. To move items in, choose Select in another list, then Move to folder.'
            : `A new item made here is kept in this vault. To move an item in, open it and choose “${place.name}” under Move to….`}</p>
          <button className="btn btn-primary" onClick={onNew}><IconPlus size={16} />Add an item</button></>
      ) : hasEntries ? (
        <><h3>Nothing here</h3><p>No items in this view match. Try another folder or search.</p>
          {filtered && onShowAll ? <button className="btn btn-secondary" onClick={onShowAll}>Show all items</button> : null}</>
      ) : (
        <>
          <h3>Your vault is empty</h3>
          <p>Add your first login. It is encrypted on this device before it is saved.</p>
          <button className="btn btn-primary" onClick={onNew}><IconPlus size={16} />Add an item</button>
          <Link to="/app/import-export" className="btn btn-secondary"><IconUpload size={16} />Import from another manager</Link>
        </>
      )}
    </div>
  )
}

/** Joining an organization (B4): while an admin has yet to confirm you, what
 *  to do (read them your fingerprint); once confirmed, where to find what is
 *  shared — once per organization. */
function MemberOnboarding({ teams }: { teams: ReturnType<typeof useTeams> }) {
  const [seen, setSeen] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('vault.org-welcome') ?? '[]') as string[]) } catch { return new Set() }
  })
  const dismiss = (id: string) => {
    const next = new Set(seen).add(id)
    setSeen(next)
    try { localStorage.setItem('vault.org-welcome', JSON.stringify([...next])) } catch { /* shown again next time */ }
  }
  const waiting = teams.orgs.filter((o) => o.status === 'accepted')
  const fresh = teams.orgs.filter((o) => o.status === 'confirmed' && o.role !== 'owner' && !seen.has(o.id))
  return (
    <>
      {waiting.map((o) => (
        <div key={o.id} className="alert alert-info list-alert onboarding" role="status">
          <span><strong>You have joined {o.name}.</strong> An admin must confirm you before anything is shared with you. When they ask, read them your fingerprint — on a call or in person, not by chat:
            {teams.identity ? <code className="onboarding-fp">{teams.identity.fingerprint}</code> : null}</span>
        </div>
      ))}
      {fresh.map((o) => (
        <div key={o.id} className="alert alert-ok list-alert onboarding" role="status">
          <span><strong>You are in {o.name}.</strong> What it shares with you is among your items, and by collection under <strong>Shared</strong>, encrypted to your own key. {o.policies.requireTwoFactor ? 'It requires two-factor sign-in. ' : ''}Ask an admin if you need a collection you cannot see.</span>
          <button className="btn btn-ghost btn-sm" onClick={() => dismiss(o.id)}>Got it</button>
        </div>
      ))}
    </>
  )
}
