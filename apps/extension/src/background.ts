// The extension's background (decisions/0029): the only place the vault key
// is held, and the only code that talks to the server.
//
// Unlocked state lives in chrome.storage.session: in memory, never on disk,
// gone when the browser closes, and not readable by content scripts. The
// decrypted items are cached in this worker's memory only and rebuilt from the
// server when the worker restarts.

import { DEFAULT_PREFS, type GeneratorPrefs, type StoredPasskey, assertPasskey, createPasskey, effectiveLockMinutes, generateFromPrefs, formatDate, matchSite, normalizePrefs, rankForPage, readField, rpIdAllowed, subtitle, typeSpec } from '@vault/core'
import { WORDS } from '@vault/core/words'
import {
  type EntryContent,
  type KdfParams,
  SecretKeyFormatError,
  costOf,
  deriveAccountProof,
  deriveLoginKeys,
  kdfProblem,
  fromBase64Url,
  totpFromStored,
  openCollectionKey,
  openCollectionMeta,
  Keyring,
  type SealedVault,
  openEntry,
  openVaults,
  openOrgKey,
  openOrgMeta,
  openSharedItem,
  parseSecretKey,
  sealEntry,
  sealHistory,
  unsealJson,
  utf8Encode,
  toBase64Url,
  unwrapIdentityPrivateKey,
  unwrapVaultKey,
  wipe,
} from '@vault/crypto'

import { checkGrant, openTrust, sealTrust, trustedSigners } from '../../web/src/features/orgs/grants.js'
import { forgetSecretKey, loadSecretKey, storeSecretKey } from '../../web/src/lib/secretkey.js'
import { ApiError, type Session, api } from './api.js'
import { fillLogin } from './fill.js'
import { askPage, tellPage } from './keytab.js'
import { INLINE_ORIGINS, type DetailField, type ItemDetail, type KeyOffer, type ItemSummary, type ItemsReply, type Request, type StateReply, type UnlockReply, type Wire } from './messages.js'

interface Server { url: string; name: string }
interface Unlocked {
  email: string
  vaultKey: string
  accessToken: string
  refreshToken: string
  accessExpiresAt: number
  kdf: KdfParams
  idleMinutes: number
  lastActive: number
  /** The account's generator preferences (Settings → Preferences). */
  generator?: GeneratorPrefs
}
/** `fill`: the collection's permission set allows filling (decisions/0032, 2b). */
interface Shared { orgId: string; collectionId: string; where: string; hidePasswords: boolean; fill: boolean; sensitive: boolean }
/** `key` is unique across the vault and shared collections; `id` is the
 *  item's own id where it lives. */
type Item = EntryContent & { id: string; key: string; shared?: Shared; vaultId?: string }

/** The account's other vaults as last loaded, still sealed: opened again with
 *  the vault key when an item in one is saved. */
let sealedVaults: SealedVault[] = []

/** The keys for the account's vaults, from the vault key. */
const keyring = async (accountKey: Uint8Array) => new Keyring(accountKey, await openVaults(sealedVaults, accountKey))

/** An item's content, without what this extension adds about where it sits. */
const contentOf = (item: Item): EntryContent => { const { id: _i, key: _k, shared: _s, vaultId: _v, ...content } = item; return content }

const DEFAULT_IDLE_MINUTES = 15

class Locked extends Error { constructor() { super('Vault is locked.'); this.name = 'Locked' } }

// ── State ────────────────────────────────────────────────────────────────────

const getServer = async (): Promise<Server | null> => ((await chrome.storage.local.get('server'))['server'] as Server | undefined) ?? null
const getUnlocked = async (): Promise<Unlocked | null> => ((await chrome.storage.session.get('unlocked'))['unlocked'] as Unlocked | undefined) ?? null
const saveUnlocked = (u: Unlocked) => chrome.storage.session.set({ unlocked: u })

let cache: Item[] | null = null
let notice: string | undefined
let used: Record<string, number> | null = null

async function usedAt(): Promise<Record<string, number>> {
  used ??= ((await chrome.storage.session.get('used'))['used'] as Record<string, number> | undefined) ?? {}
  return used
}
async function markUsed(id: string) {
  const u = await usedAt()
  u[id] = Date.now()
  await chrome.storage.session.set({ used: u })
}

async function lock(): Promise<void> {
  const u = await getUnlocked()
  const server = await getServer()
  cache = null
  used = null
  notice = undefined
  // After any change under way, which would otherwise write the keys back.
  patching = patching.then(() => chrome.storage.session.clear())
  await patching
  // End this device's session on the server too, so locked browsers do not
  // pile up in Settings → Devices. Best effort: locking never waits on it.
  if (u && server) void api(server.url).signOut(u.refreshToken).catch(() => {})
}

/** Changes part of what is held, one change at a time: two written together
 *  could put a used refresh token back over its replacement. */
let patching: Promise<unknown> = Promise.resolve()
function patchUnlocked(change: (u: Unlocked) => Partial<Unlocked> | null): Promise<boolean> {
  const run = patching.then(async () => {
    const u = await getUnlocked()
    const fields = u && change(u)
    if (!u || !fields) return false
    await saveUnlocked({ ...u, ...fields })
    return true
  })
  patching = run.catch(() => {})
  return run
}

async function touch() {
  await patchUnlocked(() => ({ lastActive: Date.now() }))
}

/** A fresh access token. Refreshes are serialised: two at once would present
 *  the same refresh token twice, which the server treats as a replay. */
let refreshing: Promise<string> | null = null
async function token(): Promise<string> {
  const u = await getUnlocked()
  if (!u) throw new Locked()
  if (Date.now() < u.accessExpiresAt - 60_000) return u.accessToken
  refreshing ??= (async () => {
    const server = await getServer()
    try {
      if (!server) throw new Locked()
      const a = api(server.url)
      const refused = (err: unknown) => err instanceof ApiError && (err.status === 401 || err.status === 403)
      let next: Session
      try {
        next = await a.refresh(u.refreshToken).catch(async (err: unknown) => {
          if (refused(err)) throw err
          // A dropped connection: once more, which the server allows for a minute.
          await new Promise((r) => setTimeout(r, 1500))
          return a.refresh(u.refreshToken)
        })
      } catch (err) {
        if (refused(err)) throw new Locked()
        // Being offline is not being signed out: stay unlocked, and say why.
        if (Date.now() < u.accessExpiresAt) return u.accessToken
        throw err
      }
      const renewed = { accessToken: next.accessToken, refreshToken: next.refreshToken, accessExpiresAt: Date.now() + next.expiresIn * 1000 }
      if (!(await patchUnlocked((now) => (now.refreshToken === u.refreshToken ? renewed : null)))) {
        // Locked while this was on its way.
        void a.signOut(next.refreshToken).catch(() => {})
        throw new Locked()
      }
      return next.accessToken
    } catch (err) {
      if (err instanceof Locked && (await getUnlocked())?.refreshToken === u.refreshToken) await lock()
      throw err
    }
  })().finally(() => { refreshing = null })
  return refreshing
}

async function items(): Promise<Item[]> {
  if (cache) return cache
  const u = await getUnlocked()
  const server = await getServer()
  if (!u || !server) throw new Locked()
  const a = api(server.url)
  const token1 = await token()
  const key = fromBase64Url(u.vaultKey)
  try {
    const vault = await a.vault(token1)
    sealedVaults = vault.vaults ?? []
    const ring = await keyring(key)
    const own = (await Promise.all(vault.entries.map(async (e) => {
      const k = ring.keyFor(e.vaultId)
      try { return k ? { ...(await openEntry(e.id, e.blob, k)), id: e.id, key: e.id, ...(e.vaultId ? { vaultId: e.vaultId } : {}) } : null } catch { return null }
    }))).filter((x): x is Item => x !== null && !x.archived)
    // Shared collections are best effort: a problem there must not hide the
    // person's own vault.
    let shared: Item[] = []
    notice = undefined
    try {
      // A personal Vault has no organizations (decisions/0030).
      const orgsOn = (await a.instance().catch(() => null))?.features?.organizations ?? true
      const res = orgsOn ? await loadShared(server.url, token1, key) : { items: [], refused: 0, idle: [] }
      shared = res.items
      if (res.refused) notice = `${res.refused} shared collection${res.refused === 1 ? ' was' : 's were'} not opened: the key was not signed by an admin you trust. Open Vault to check.`
      // The strictest idle limit among organizations sets the lock, as in the web app.
      if (res.idle.length) {
        const limit = Math.min(u.idleMinutes, ...res.idle)
        await patchUnlocked((now) => (limit < now.idleMinutes ? { idleMinutes: limit } : null))
      }
    } catch {
      notice = 'Shared collections could not be loaded. Your own items are shown.'
    }
    cache = [...own, ...shared].sort((x, y) => x.name.localeCompare(y.name))
  } finally { wipe(key) }
  return cache
}

/** Every shared collection this account may open, decrypted (decisions/0015).
 *  Each grant is checked as the web app checks it (0025, grants.ts): a key
 *  whose signature fails against a trusted admin is not used. Nothing is
 *  written here except pinning the owner on first sight, as the web app does. */
async function loadShared(server: string, token1: string, vaultKey: Uint8Array): Promise<{ items: Item[]; refused: number; idle: number[] }> {
  const a = api(server)
  const me = await a.me(token1)
  const out: Item[] = []
  const idle: number[] = []
  let refused = 0
  if (!me.identity) return { items: out, refused, idle }
  const publicKey = fromBase64Url(me.identity.publicKey)
  const privateKey = await unwrapIdentityPrivateKey(me.identity.wrappedPrivateKey, vaultKey)
  try {
    for (const row of (await a.orgs(token1)).orgs) {
      if (row.status !== 'confirmed' || !row.orgKeyBlob) continue
      if (row.policies.maxIdleMinutes) idle.push(row.policies.maxIdleMinutes)
      if (row.policyGap) continue
      const orgKey = await openOrgKey(privateKey, publicKey, row.orgKeyBlob, row.id)
      try {
        const orgName = (await openOrgMeta(row.id, row.nameBlob, orgKey)).name
        const members = (await a.members(token1, row.id).catch(() => ({ members: [] }))).members
        const trust = await openTrust(row.id, vaultKey, (await a.getTrust(token1, row.id).catch(() => ({ blob: null }))).blob)
        const ts = await trustedSigners(row.id, members, trust, async (t) => { await a.putTrust(token1, row.id, await sealTrust(row.id, vaultKey, t)).catch(() => {}) })
        for (const c of (await a.collections(token1, row.id)).collections) {
          if (!c.access || c.access.keyVersion !== c.keyVersion) continue
          const status = await checkGrant(row.id, c.id, c.keyVersion, c.access,
            { publicKey: me.identity.publicKey, signingKey: me.identity.signingPublicKey ?? null, userId: me.userId }, ts.signers, ts.trust)
          if (status === 'bad') { refused++; continue }
          const collKey = await openCollectionKey(privateKey, publicKey, c.access.keyBlob, c.id, c.keyVersion)
          try {
            const name = (await openCollectionMeta(row.id, c.id, c.nameBlob, orgKey).catch(() => ({ name: 'Collection' }))).name
            const where = row.kind === 'direct' ? name : `${orgName} / ${name}`
            for (const it of (await a.items(token1, row.id, c.id)).items) {
              try {
                // `exposed` and `sensitive` are the server's word, never the blob's.
                const { exposed: _x, sensitive: _s, ...content } = (await openSharedItem(c.id, it.id, it.keyVersion, it.blob, collKey)) as EntryContent & { exposed?: unknown; sensitive?: unknown }
                if (content.archived) continue
                out.push({ ...content, id: it.id, key: `${c.id}/${it.id}`, shared: { orgId: row.id, collectionId: c.id, where, hidePasswords: c.access.hidePasswords, fill: c.access.rights?.fill ?? true, sensitive: !!it.sensitive } })
              } catch { /* an item under an older key; rotation re-seals it */ }
            }
          } finally { wipe(collKey) }
        }
      } finally { wipe(orgKey) }
    }
  } finally { wipe(privateKey) }
  return { items: out, refused, idle }
}

/** Tell the organization a shared item was filled or copied (its audit, and
 *  its admins when the item is sensitive). Best effort. */
async function report(item: Item, action: 'view' | 'reveal' | 'copy' | 'fill') {
  if (!item.shared) return
  const server = await getServer()
  if (!server) return
  try { await api(server.url).report(await token(), item.shared.orgId, action, item.shared.collectionId, item.id) } catch { /* the action still happened */ }
}

// ── Actions ──────────────────────────────────────────────────────────────────

async function setServer(input: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  let url: URL
  try { url = new URL(/^[a-z]+:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`) } catch { return { ok: false, error: 'That is not a web address.' } }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return { ok: false, error: 'Use the https:// address of your Vault server.' }
  const origin = url.origin
  if (!(await chrome.permissions.contains({ origins: [`${origin}/*`] }))) return { ok: false, error: 'The extension needs permission to reach that server.' }
  try {
    const instance = await api(origin).instance()
    await lock()
    await chrome.storage.local.set({ server: { url: origin, name: instance.name || 'Vault' } satisfies Server })
    return { ok: true, name: instance.name || 'Vault' }
  } catch {
    return { ok: false, error: 'No Vault server answered at that address.' }
  }
}

type UnlockInput = Omit<Extract<Request, { type: 'unlock' }>, 'type' | 'second'> & { second?: Record<string, unknown> }

async function unlock(req: UnlockInput): Promise<UnlockReply> {
  const server = await getServer()
  if (!server) return { ok: false, error: 'Choose your Vault server first.' }
  const a = api(server.url)
  const email = req.email.trim()

  let typed: Uint8Array | undefined
  try { typed = req.secretKey?.trim() ? await parseSecretKey(req.secretKey) : undefined }
  catch (err) { return { ok: false, needSecretKey: true, error: err instanceof SecretKeyFormatError ? err.message : 'That is not a valid secret key.' } }

  // The second factor, asked for by whichever step checks it.
  const secondOrError = async (err: unknown, wrong: string): Promise<UnlockReply> => {
    if (err instanceof ApiError && err.code === 'two_factor_required') {
      const details = (err.details ?? {}) as { methods?: string[]; webauthn?: Record<string, unknown> | null }
      const methods = details.methods ?? ['totp', 'recovery']
      const kept = await loadSecretKey(email)
      kept?.fill(0)
      return {
        ok: false, needSecond: methods, error: 'This account has two-factor sign-in.',
        ...(details.webauthn ? { key: { options: details.webauthn, at: Date.now() } } : {}),
        // Asked for along with the key: whether the account has one is known
        // only after the second factor, and a key's answer works once.
        ...(kept || typed ? {} : { secretKeyMissing: true }),
      }
    }
    // The passwords were right; the code or key was not.
    if (err instanceof ApiError && err.code === 'invalid_two_factor') return { ok: false, needSecond: [], error: err.message }
    if (err instanceof ApiError && err.status === 401) return { ok: false, error: wrong, ...(req.second ? { needSecond: [] } : {}) }
    return { ok: false, error: err instanceof Error ? err.message : 'Could not sign in.' }
  }

  // Step one (decisions/0036): the account, with its password and second
  // factor. Without an account password, the old master-password sign-in,
  // for accounts that have not set one yet.
  let kdf: KdfParams
  let accountToken: string | undefined
  if (req.accountPassword) {
    try {
      const { account } = await a.accountPrelogin(email)
      const r = await a.accountLogin(email, await deriveAccountProof(req.accountPassword, account), req.second)
      kdf = r.kdf
      accountToken = r.accountToken
    } catch (err) { return await secondOrError(err, 'Wrong email or account password.') }
  } else {
    try { ({ kdf } = await a.prelogin(email)) } catch (err) { return { ok: false, error: err instanceof Error ? err.message : 'Could not reach the server.' } }
  }

  // The web app's rule (decisions/0027): a secret key held here is always
  // used, and a server that says the account has none is not answered.
  const held = await loadSecretKey(email)
  if (held && kdf.version !== 2) {
    held.fill(0)
    return { ok: false, heldButRefused: true, error: 'This browser holds a secret key for this account, but the server says the account has none. If you removed it, forget it here; otherwise do not continue.' }
  }
  const secretKey = held ?? typed
  if (kdf.version === 2 && !secretKey) return { ok: false, needSecretKey: true, error: 'This account uses a secret key. Enter it from your Emergency Kit; this browser keeps it after that.' }

  // Argon2id or PBKDF2, as the account says (decisions/0028), within limits.
  if (kdfProblem(kdf)) return { ok: false, error: 'The server sent key settings Vault does not use, so nothing was derived.' }
  const keys = await deriveLoginKeys(req.password, fromBase64Url(kdf.salt), costOf(kdf), kdf.version === 2 ? secretKey : undefined)
  if (held) held.fill(0)
  try {
    let res
    if (accountToken) {
      // Step two: the master password's proof, with the account sign-in.
      try { res = await a.unlockVault(accountToken, keys.authKey) } catch (err) {
        // The account sign-in just made is not kept: the next try makes its own.
        void a.accountSignOut(accountToken).catch(() => {})
        return { ok: false, error: err instanceof ApiError && err.status === 401 ? (kdf.version === 2 ? 'Wrong master password or secret key.' : 'Wrong master password.') : err instanceof Error ? err.message : 'Could not unlock.' }
      }
      // The extension keeps its own sign-in in session memory; the account
      // sign-in is not needed again.
      void a.accountSignOut(res.accountToken).catch(() => {})
    } else {
      try { res = await a.login(email, keys.authKey, req.second) } catch (err) {
        if (err instanceof ApiError && err.code === 'account_password_required') return { ok: false, needAccountPassword: true, error: 'This account signs in with its account password first. Enter it above.' }
        return await secondOrError(err, kdf.version === 2 ? 'Wrong email, master password or secret key.' : 'Wrong email or master password.')
      }
    }
    const vaultKey = await unwrapVaultKey(res.wrappedVaultKey, keys.kek, 'master')
    if (typed && !held && kdf.version === 2) await storeSecretKey(email, typed).catch(() => {})
    // The person's own auto-lock and generator choices (sealed preferences),
    // shortened by the server's policy, as in the web app.
    let idleMinutes = DEFAULT_IDLE_MINUTES
    let generator: GeneratorPrefs = DEFAULT_PREFS.generator
    try {
      const [me, prefsBlob] = await Promise.all([a.me(res.accessToken), a.prefs(res.accessToken).catch(() => ({ blob: null }))])
      const prefs = prefsBlob.blob ? normalizePrefs(await unsealJson(vaultKey, prefsBlob.blob, utf8Encode('vault.prefs.v1'))) : DEFAULT_PREFS
      idleMinutes = effectiveLockMinutes(prefs, me.policy.maxIdleMinutes)
      generator = prefs.generator
    } catch { /* the defaults */ }
    cache = null
    await saveUnlocked({
      email, vaultKey: toBase64Url(vaultKey), accessToken: res.accessToken, refreshToken: res.refreshToken,
      accessExpiresAt: Date.now() + res.expiresIn * 1000, kdf: res.kdf, idleMinutes, generator, lastActive: Date.now(),
    })
    wipe(vaultKey)
    await chrome.alarms.create('idle', { periodInMinutes: 1 })
    return { ok: true }
  } finally {
    wipe(keys.kek)
    typed?.fill(0)
  }
}

// ── Unlocking with a security key or passkey ─────────────────────────────────
//
// A key answers only to the server's own origin, so it cannot be asked from
// here. The server's page in a tab asks it, and hands back the signed answer;
// the sign-in itself stays here. What was typed waits in this worker's memory,
// never in storage, for three minutes at most.

const KEY_WAIT_MS = 3 * 60_000
/** A challenge older than this is asked for again: the server keeps it for five minutes. */
const OFFER_FRESH_MS = 60_000
const KEY_PAGE = '/app/extension-key'
const TAB_CLOSED = 'The Vault tab was closed before the key answered. Try again.'

let keyWait: { tabId: number; stop: (why: string) => void } | null = null
let keyError = ''

function cancelKey(why = ''): void {
  keyWait?.stop(why)
  keyWait = null
  keyError = why
}

async function unlockWithKey(req: Extract<Request, { type: 'unlockWithKey' }>): Promise<UnlockReply | { ok: true; waiting: true }> {
  cancelKey()
  const server = await getServer()
  if (!server) return { ok: false, error: 'Choose your Vault server first.' }
  let offer: KeyOffer | undefined = req.offer
  if (!offer || Date.now() - offer.at > OFFER_FRESH_MS) {
    const first = await unlock(req)
    if (first.ok || !first.key) return first
    offer = first.key
  }
  const [opener] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  const tab = await chrome.tabs.create({ url: `${server.url}${KEY_PAGE}`, ...(opener?.id !== undefined ? { openerTabId: opener.id } : {}) })
  const tabId = tab.id!
  void finishWithKey(req, server.url, tabId, offer.options)
  return { ok: true, waiting: true }
}

async function finishWithKey(req: UnlockInput, server: string, tabId: number, options: Record<string, unknown>): Promise<void> {
  let stop!: (why: string) => void
  const stopped = new Promise<{ stopped: string }>((resolve) => { stop = (why) => resolve({ stopped: why }) })
  const wait = { tabId, stop }
  keyWait = wait
  const closed = (id: number) => { if (id === tabId) stop(TAB_CLOSED) }
  chrome.tabs.onRemoved.addListener(closed)
  // An idle worker is stopped after 30 seconds, which would drop what was
  // typed; any extension call keeps it.
  const awake = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000)
  const late = setTimeout(() => stop('The key did not answer in time. Try again.'), KEY_WAIT_MS)
  const run = async <A extends unknown[], R>(func: (...args: A) => R, args: A) =>
    (await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func, args }))[0]?.result
  let failure = ''
  try {
    const asked = await Promise.race([stopped, (async () => {
      await loaded(tabId)
      return await run(askPage, [server, JSON.stringify(options)])
    })()])
    if (asked && 'stopped' in asked) {
      failure = asked.stopped
      if (!failure) { await chrome.tabs.remove(tabId).catch(() => {}); return }
    } else if (!asked || 'problem' in asked) {
      failure = asked?.problem === 'missing' ? 'Your Vault server is older than this extension and cannot ask for the key here. Use a recovery code, or ask for the server to be updated.'
        : 'The Vault tab did not open at your server\'s address. Check the address the extension is connected to.'
    } else {
      const res = await unlock({ email: req.email, password: req.password, ...(req.accountPassword ? { accountPassword: req.accountPassword } : {}), ...(req.secretKey ? { secretKey: req.secretKey } : {}), second: { webauthn: JSON.parse(asked.answer) as unknown } })
      if (res.ok) {
        // Cancelled, or another server chosen, while the answer was checked.
        if (keyWait !== wait) { await lock(); return }
        keyWait = null
        // Back to the page the person came from, with the popup open.
        await chrome.tabs.remove(tabId).catch(() => {})
        await chrome.action.openPopup().catch(() => {})
        return
      }
      failure = res.error
    }
  } catch {
    const open = await chrome.tabs.get(tabId).then(() => true, () => false)
    failure = open ? 'The key could not be used in that tab. Try again.' : TAB_CLOSED
  } finally {
    clearInterval(awake); clearTimeout(late)
    chrome.tabs.onRemoved.removeListener(closed)
    if (keyWait === wait) { keyWait = null; keyError = failure }
  }
  await run(tellPage, [server, failure]).catch(() => {})
}

/** Resolves once a tab has loaded its page. */
async function loaded(tabId: number): Promise<void> {
  while (keyWait?.tabId === tabId) {
    if ((await chrome.tabs.get(tabId)).status === 'complete') return
    await new Promise((r) => setTimeout(r, 100))
  }
}

const summary = (e: Item): ItemSummary => ({
  id: e.key, name: e.name, username: e.username ?? '', host: e.url ? hostOfUrl(e.url) : '',
  hasPassword: !!e.password, hasTotp: !!e.totpSecret, favorite: e.favorite, subtitle: subtitle(e),
  ...(e.shared ? { where: e.shared.where, ...(e.shared.hidePasswords ? { passwordHidden: true } : {}) } : {}),
})
function hostOfUrl(url: string): string {
  try { return new URL(url.includes('://') ? url : `https://${url}`).hostname } catch { return url }
}

async function listItems(pageUrl?: string): Promise<ItemsReply> {
  const all = await items()
  const u = await usedAt()
  // A shared item whose permission set does not allow filling is not offered (2b).
  const fillable = all.filter((e) => e.shared?.fill !== false)
  const matches = pageUrl ? rankForPage(fillable, pageUrl, (e) => e.url, (e) => u[e.key] ?? 0).map((e) => e.key) : []
  return { items: all.map(summary), matches, ...(notice ? { notice } : {}) }
}

async function find(id: string): Promise<Item> {
  const item = (await items()).find((e) => e.key === id)
  if (!item) throw new Error('That item is no longer in your vault.')
  return item
}

async function fill(id: string, tabId: number): Promise<{ filled: number; error?: string }> {
  const item = await find(id)
  if (item.shared?.fill === false) return { filled: 0, error: 'Your organization does not allow filling this item.' }
  // The tab's URL, as the browser reports it — never as the popup says.
  const tab = await chrome.tabs.get(tabId)
  if (!tab.url) return { filled: 0, error: 'This page cannot be filled.' }
  if (!matchSite(item.url, tab.url)) return { filled: 0, error: `This item is not for ${hostOfUrl(tab.url)}.` }
  const origin = new URL(tab.url).origin
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: fillLogin,
    args: [item.username ?? '', item.password ?? '', origin],
  })
  const filled = (result?.result as { filled: number } | undefined)?.filled ?? 0
  if (filled) { await markUsed(id); void report(item, 'fill') }
  return filled ? { filled } : { filled: 0, error: 'No login form was found on this page.' }
}

async function reveal(id: string, field: 'username' | 'password' | 'totp'): Promise<{ value: string | null; expiresIn?: number }> {
  const item = await find(id)
  // "Hide passwords" is the organization's policy, kept by the app (0015).
  if (field === 'password' && item.shared?.hidePasswords) throw new Error('Your organization hides this password. It can be filled, not copied.')
  await markUsed(id)
  void report(item, 'copy')
  if (field === 'totp') {
    if (!item.totpSecret) return { value: null }
    const code = await totpFromStored(item.totpSecret)
    return { value: code.code, expiresIn: code.secondsRemaining }
  }
  return { value: (field === 'username' ? item.username : item.password) ?? null }
}

/** An item's own page: what its type holds, its own fields and its notes. The
 *  same rules as the web app: secrets are masked, and withheld altogether when
 *  the organization hides passwords. */
async function detail(id: string): Promise<ItemDetail> {
  const item = await find(id)
  const spec = typeSpec(item.type)
  const withhold = item.shared?.hidePasswords === true
  const secret = (ref: string, label: string, kind: 'secret' | 'secretBlock'): DetailField => ({ ref, label, kind, ...(withhold ? { withheld: true as const } : {}) })
  const fields: DetailField[] = []
  for (const f of spec.fields) {
    const value = readField(item, f)
    if (!value) continue
    const ref = `f:${f.key}`
    if (f.kind === 'secret' || f.kind === 'secretBlock') fields.push(secret(ref, f.label, f.kind))
    else if (f.kind === 'totp') fields.push({ ref, label: 'One-time code', kind: 'code' }) // the current code, never its key
    else if (f.kind === 'select') fields.push({ ref, label: f.label, kind: 'text', value: f.options?.find(([k]) => k === value)?.[1] ?? value })
    else fields.push({ ref, label: f.label, kind: f.kind === 'url' ? 'url' : f.kind === 'multiline' ? 'block' : 'text', value: f.kind === 'date' ? formatDate(value) : value })
  }
  item.customFields.forEach((c, i) => {
    if (!c.value) return
    fields.push(c.hidden ? secret(`c:${i}`, c.label || 'Hidden field', 'secret') : { ref: `c:${i}`, label: c.label || 'Field', kind: 'text', value: c.value })
  })
  void report(item, 'view')
  return {
    id, name: item.name, type: spec.label, fields, attachments: item.attachments?.length ?? 0,
    passkeys: (item.passkeys ?? []).map((p) => ({ user: p.userDisplayName || p.userName, site: p.rpId })),
    ...(item.notes ? { notes: item.notes } : {}),
    ...(item.shared ? { where: item.shared.where, sensitive: item.shared.sensitive } : {}),
  }
}

/** The value of one field, when the person shows or copies it. */
async function fieldValue(id: string, ref: string, to: 'reveal' | 'copy'): Promise<{ value: string }> {
  const item = await find(id)
  const custom = ref.startsWith('c:') ? item.customFields[Number(ref.slice(2))] : undefined
  const spec = ref.startsWith('f:') ? typeSpec(item.type).fields.find((f) => f.key === ref.slice(2)) : undefined
  if (!custom && !spec) throw new Error('That field is no longer there.')
  const isSecret = custom ? custom.hidden : ['secret', 'secretBlock'].includes(spec!.kind)
  if (isSecret && item.shared?.hidePasswords) throw new Error('Your organization hides this. It can be filled, not seen or copied.')
  void report(item, to)
  const value = custom ? custom.value : readField(item, spec!)
  return { value: spec?.kind === 'totp' && value ? (await totpFromStored(value)).code : value }
}

/** Locks when the idle limit has passed. Checked by the alarm and before
 *  every request, so a computer that slept through the alarm still locks. */
async function lockIfIdle(): Promise<void> {
  const u = await getUnlocked()
  if (u && Date.now() - u.lastActive > u.idleMinutes * 60_000) await lock()
}

async function handle(req: Request): Promise<unknown> {
  await lockIfIdle()
  if (req.type !== 'state') await touch()
  switch (req.type) {
    case 'state': {
      const server = await getServer()
      const u = await getUnlocked()
      return { server: server?.url ?? null, serverName: server?.name ?? null, locked: !u, email: u?.email ?? null, inline: await inlineOn(), passkeys: await passkeysOn(), key: keyWait ? { waiting: true } : keyError ? { error: keyError } : null } satisfies StateReply
    }
    case 'setServer': cancelKey(); return setServer(req.url)
    case 'forgetServer': cancelKey(); await lock(); await chrome.storage.local.remove('server'); return { ok: true }
    case 'unlock': cancelKey(); return unlock(req)
    case 'unlockWithKey': return unlockWithKey(req)
    case 'cancelKey': cancelKey(); return { ok: true }
    case 'forgetSecretKey': await forgetSecretKey(req.email); return { ok: true }
    case 'items': return listItems(req.pageUrl)
    case 'reveal': return reveal(req.id, req.field)
    case 'item': return detail(req.id)
    case 'field': return fieldValue(req.id, req.ref, req.to)
    case 'fill': return fill(req.id, req.tabId)
    case 'sync': cache = null; await items(); return { ok: true }
    case 'lock': cancelKey(); await lock(); return { ok: true }
    case 'setInline': return setInline(req.on)
    case 'setPasskeys': return setPasskeys(req.on)
  }
}

// ── Inside pages (stage 3) ───────────────────────────────────────────────────

const INLINE_ID = 'vault-inline'

async function inlineOn(): Promise<boolean> { return ((await chrome.storage.local.get('inline'))['inline'] as boolean | undefined) ?? false }

async function setInline(on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [INLINE_ID] })).length > 0
  if (on) {
    if (!(await chrome.permissions.contains({ origins: INLINE_ORIGINS }))) return { ok: false, error: 'The extension needs permission to work inside pages.' }
    if (!registered) await chrome.scripting.registerContentScripts([{ id: INLINE_ID, js: ['content.js'], matches: INLINE_ORIGINS, runAt: 'document_idle', allFrames: false }])
  } else if (registered) {
    await chrome.scripting.unregisterContentScripts({ ids: [INLINE_ID] })
  }
  await chrome.storage.local.set({ inline: on })
  return { ok: true }
}

/** A submission still being compared with the vault, per tab. The next page
 *  often asks for its offer before that finishes; it waits for it. */
const submitting = new Map<number, Promise<unknown>>()

interface Pending { kind: 'save' | 'update'; key?: string; name?: string; url: string; host: string; username: string; password: string; at: number
  /** The new login's id, chosen once: a save tried again writes the same item, not a second one. */
  id: string }
const OFFER_MS = 3 * 60_000

async function pendingFor(tabId: number): Promise<Pending | null> {
  const all = ((await chrome.storage.session.get('offers'))['offers'] as Record<string, Pending> | undefined) ?? {}
  const p = all[tabId]
  return p && Date.now() - p.at < OFFER_MS ? p : null
}
async function setPending(tabId: number, p: Pending | null) {
  const all = ((await chrome.storage.session.get('offers'))['offers'] as Record<string, Pending> | undefined) ?? {}
  if (p) all[tabId] = p; else delete all[tabId]
  await chrome.storage.session.set({ offers: all })
}

const hostLabel = (url: string) => hostOfUrl(url).replace(/^www\./, '')

/** What to offer after a password was submitted on a page: nothing when the
 *  vault already has it, an update when this site's login for the username
 *  has another password, a new login otherwise. Shared items are not edited
 *  from here. */
async function offerFor(url: string, username: string, password: string): Promise<Pending | null> {
  const all = await items()
  const here = all.filter((e) => matchSite(e.url, url))
  const same = (e: Item) => (e.username ?? '').toLowerCase() === username.toLowerCase()
  const candidates = username ? here.filter(same) : here.length === 1 ? here : []
  if (candidates.some((e) => e.password === password)) return null
  const mine = candidates.find((e) => !e.shared)
  if (candidates.length && !mine) return null
  const base = { url, host: hostLabel(url), username: username || mine?.username || '', password, at: Date.now(), id: crypto.randomUUID() }
  return mine ? { ...base, kind: 'update', key: mine.key, name: mine.name } : { ...base, kind: 'save' }
}

/** Save a new login, or update one's password, keeping its previous version
 *  in history as the web app does. */
async function answer(p: Pending): Promise<void> {
  const u = await getUnlocked()
  const server = await getServer()
  if (!u || !server) throw new Locked()
  const a = api(server.url)
  const key = fromBase64Url(u.vaultKey)
  try {
    const now = new Date().toISOString()
    if (p.kind === 'update' && p.key) {
      // Read again first: the copy here may be older than a change made elsewhere.
      cache = null
      const prev = (await items()).find((e) => e.key === p.key && !e.shared)
      if (!prev) throw new Error('That login is no longer in your vault, so it was not updated.')
      const id = prev.id
      const before = contentOf(prev)
      const after: EntryContent = { ...before, password: p.password, passwordChangedAt: now }
      // Sealed for the vault it is in, and saved there.
      const itemKey = (await keyring(key)).keyFor(prev.vaultId)
      if (!itemKey) throw new Error('That login\'s vault could not be opened, so it was not updated.')
      const t = await token()
      await a.addHistory(t, id, await sealHistory(id, before, itemKey))
      await a.putEntry(t, id, await sealEntry(id, after, itemKey), prev.vaultId)
    } else {
      const id = p.id
      let origin = p.url
      try { origin = new URL(p.url).origin } catch { /* as given */ }
      const entry: EntryContent = { name: p.host, type: 'login', username: p.username, password: p.password, url: origin, tags: [], customFields: [], favorite: false, passwordChangedAt: now }
      await a.putEntry(await token(), id, await sealEntry(id, entry, key))
    }
    cache = null
  } finally { wipe(key) }
}

// ── Passkeys in Vault (decisions/0035) ─────────────────────────────────────

const PASSKEY_PAGE_ID = 'vault-passkey-page'
const PASSKEY_BRIDGE_ID = 'vault-passkey-bridge'
const PASSKEY_MS = 5 * 60_000

async function passkeysOn(): Promise<boolean> { return ((await chrome.storage.local.get('passkeys'))['passkeys'] as boolean | undefined) ?? false }

/** Two scripts, registered at run time like the inline one: the page-world
 *  wrapper of navigator.credentials, and the isolated bridge with the UI. */
async function setPasskeys(on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const ids = [PASSKEY_PAGE_ID, PASSKEY_BRIDGE_ID]
  const registered = (await chrome.scripting.getRegisteredContentScripts({ ids })).map((s) => s.id)
  if (on) {
    if (!(await chrome.permissions.contains({ origins: INLINE_ORIGINS }))) return { ok: false, error: 'The extension needs permission to work inside pages.' }
    const add: chrome.scripting.RegisteredContentScript[] = []
    if (!registered.includes(PASSKEY_PAGE_ID)) add.push({ id: PASSKEY_PAGE_ID, js: ['passkey-page.js'], matches: INLINE_ORIGINS, runAt: 'document_start', allFrames: false, world: 'MAIN' } as chrome.scripting.RegisteredContentScript)
    if (!registered.includes(PASSKEY_BRIDGE_ID)) add.push({ id: PASSKEY_BRIDGE_ID, js: ['passkey-bridge.js'], matches: INLINE_ORIGINS, runAt: 'document_start', allFrames: false })
    if (add.length) await chrome.scripting.registerContentScripts(add)
  } else if (registered.length) {
    await chrome.scripting.unregisterContentScripts({ ids: registered })
  }
  await chrome.storage.local.set({ passkeys: on })
  return { ok: true }
}

interface PasskeyRequest { kind: 'create' | 'get'; tabId: number; origin: string; rpId: string; challenge: string; user?: { id: string; name: string; displayName: string }; ids?: string[]; at: number }

async function passkeyRequests(): Promise<Record<string, PasskeyRequest>> {
  return ((await chrome.storage.session.get('passkeyRequests'))['passkeyRequests'] as Record<string, PasskeyRequest> | undefined) ?? {}
}
async function setPasskeyRequests(all: Record<string, PasskeyRequest>) {
  const now = Date.now()
  for (const [k, v] of Object.entries(all)) if (now - v.at > PASSKEY_MS) delete all[k]
  await chrome.storage.session.set({ passkeyRequests: all })
}

const b64uOk = (s: unknown, max = 1024): s is string => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s)
const textOk = (s: unknown, max = 256): s is string => typeof s === 'string' && s.length <= max
const fail = (name: string, message: string) => ({ error: { name, message } })

/** My own items that hold passkeys (shared items are not used for passkeys). */
async function passkeyItems(): Promise<Item[]> {
  return (await items()).filter((e) => !e.shared && e.passkeys?.length)
}

/** A page asked for a passkey. Checked here, against the tab's origin as the
 *  browser reports it; the person then chooses in the page (passkey-bridge). */
async function passkeyBegin(req: { kind?: unknown; options?: unknown }, tab: chrome.tabs.Tab, ours: boolean): Promise<unknown> {
  if (!(await passkeysOn()) || ours) return { fallback: true }
  let origin: string
  try { origin = new URL(tab.url ?? '').origin } catch { return { fallback: true } }
  const host = new URL(origin).hostname
  const o = (req.options ?? {}) as Record<string, unknown>
  if (!b64uOk(o['challenge'], 1024)) return { fallback: true }
  if (req.kind === 'create') {
    const rp = (o['rp'] ?? {}) as Record<string, unknown>
    const user = (o['user'] ?? {}) as Record<string, unknown>
    const rpId = typeof rp['id'] === 'string' && rp['id'] ? rp['id'].toLowerCase() : host
    if (!rpIdAllowed(origin, rpId)) return fail('SecurityError', 'The relying party ID is not a registrable domain suffix of this site.')
    if (!b64uOk(user['id'], 128) || !textOk(user['name']) || !textOk(user['displayName'] ?? '')) return { fallback: true }
    // Vault makes ES256 keys; a site that wants a security key gets the browser.
    if (!Array.isArray(o['algs']) || !o['algs'].includes(-7) || o['attachment'] === 'cross-platform') return { fallback: true }
    if (!(await getUnlocked())) return { locked: true, rpId }
    await touch()
    const all = (await passkeyItems()).flatMap((e) => e.passkeys!)
    const exclude = Array.isArray(o['exclude']) ? o['exclude'].filter((x): x is string => typeof x === 'string') : []
    if (all.some((p) => exclude.includes(p.credentialId))) return fail('InvalidStateError', 'Vault already has a passkey for this account.')
    const requestId = crypto.randomUUID()
    const reqs = await passkeyRequests()
    reqs[requestId] = { kind: 'create', tabId: tab.id!, origin, rpId, challenge: o['challenge'], user: { id: user['id'], name: String(user['name']), displayName: String(user['displayName'] ?? '') }, at: Date.now() }
    await setPasskeyRequests(reqs)
    return { requestId, kind: 'create', rpId, userName: String(user['name']), replaces: all.some((p) => p.rpId === rpId && p.userHandle === user['id']) }
  }
  if (req.kind === 'get') {
    const rpId = typeof o['rpId'] === 'string' && o['rpId'] ? o['rpId'].toLowerCase() : host
    if (!rpIdAllowed(origin, rpId)) return fail('SecurityError', 'The relying party ID is not a registrable domain suffix of this site.')
    if (!(await getUnlocked())) return { locked: true, rpId }
    const allow = Array.isArray(o['allow']) ? o['allow'].filter((x): x is string => typeof x === 'string') : []
    const accounts = (await passkeyItems()).flatMap((e) => e.passkeys!.filter((p) => p.rpId === rpId && (!allow.length || allow.includes(p.credentialId))).map((p) => ({ credentialId: p.credentialId, userName: p.userDisplayName || p.userName, name: e.name })))
    if (!accounts.length) return { fallback: true }
    await touch()
    const requestId = crypto.randomUUID()
    const reqs = await passkeyRequests()
    reqs[requestId] = { kind: 'get', tabId: tab.id!, origin, rpId, challenge: o['challenge'], ids: accounts.map((a) => a.credentialId), at: Date.now() }
    await setPasskeyRequests(reqs)
    return { requestId, kind: 'get', rpId, accounts }
  }
  return { fallback: true }
}

/** The person chose. A request Vault could not carry out (offline, or the
 *  server refused) is put back, so it can be tried again. */
async function passkeyFinish(req: { requestId?: unknown; credentialId?: unknown }, tab: chrome.tabs.Tab): Promise<unknown> {
  const before = typeof req.requestId === 'string' ? (await passkeyRequests())[req.requestId] : undefined
  try { return await passkeyAnswer(req, tab) } catch (err) {
    if (err instanceof Locked) return fail('NotAllowedError', 'Vault is locked.')
    if (before) await setPasskeyRequests({ ...(await passkeyRequests()), [req.requestId as string]: before })
    return { failed: err instanceof Error ? err.message : 'Something went wrong. Try again.' }
  }
}

/** The request must be this tab's, on the same origin, and recent; it is
 *  answered once. */
async function passkeyAnswer(req: { requestId?: unknown; credentialId?: unknown }, tab: chrome.tabs.Tab): Promise<unknown> {
  const reqs = await passkeyRequests()
  const p = typeof req.requestId === 'string' ? reqs[req.requestId] : undefined
  if (p) { delete reqs[req.requestId as string]; await setPasskeyRequests(reqs) }
  let origin = ''
  try { origin = new URL(tab.url ?? '').origin } catch { /* below */ }
  if (!p || p.tabId !== tab.id || p.origin !== origin || Date.now() - p.at > PASSKEY_MS) return fail('NotAllowedError', 'That request is no longer open. Try again.')
  const u = await getUnlocked()
  const server = await getServer()
  if (!u || !server) return fail('NotAllowedError', 'Vault is locked.')
  await touch()
  if (p.kind === 'get') {
    const chosen = typeof req.credentialId === 'string' && p.ids?.includes(req.credentialId) ? req.credentialId : null
    const item = chosen ? (await passkeyItems()).find((e) => e.passkeys!.some((k) => k.credentialId === chosen)) : undefined
    const stored = item?.passkeys!.find((k) => k.credentialId === chosen && k.rpId === p.rpId)
    if (!item || !stored) return fail('NotAllowedError', 'That passkey is no longer in Vault.')
    await markUsed(item.key)
    return { result: await assertPasskey(stored as StoredPasskey, { origin: p.origin, challenge: p.challenge }) }
  }
  // Create: keep it in this site's login for the same username, or a new one.
  const { stored, response } = await createPasskey({ rpId: p.rpId, origin: p.origin, challenge: p.challenge, userHandle: p.user!.id, userName: p.user!.name, userDisplayName: p.user!.displayName })
  const a = api(server.url)
  const key = fromBase64Url(u.vaultKey)
  try {
    // Read again first, so a change made elsewhere is kept.
    cache = null
    const mine = (await items()).filter((e) => !e.shared)
    const same = mine.find((e) => e.passkeys?.some((k) => k.rpId === p.rpId && k.userHandle === p.user!.id))
      ?? mine.find((e) => matchSite(e.url, p.origin) && (e.username ?? '').toLowerCase() === p.user!.name.toLowerCase())
    const t = await token()
    const sameKey = same ? (await keyring(key)).keyFor(same.vaultId) : null
    if (same && sameKey) {
      const id = same.id
      const before = contentOf(same)
      const kept = (before.passkeys ?? []).filter((k) => !(k.rpId === p.rpId && k.userHandle === p.user!.id))
      await a.addHistory(t, id, await sealHistory(id, before, sameKey))
      await a.putEntry(t, id, await sealEntry(id, { ...before, passkeys: [...kept, stored] }, sameKey), same.vaultId)
    } else {
      const id = crypto.randomUUID()
      const entry: EntryContent = { name: p.rpId, type: 'login', username: p.user!.name, url: p.origin, tags: [], customFields: [], favorite: false, passkeys: [stored] }
      await a.putEntry(t, id, await sealEntry(id, entry, key))
    }
    cache = null
  } finally { wipe(key) }
  return { result: response }
}

type ContentRequest =
  | { type: 'inline:hello' }
  | { type: 'inline:list' }
  | { type: 'inline:fill'; id: string }
  | { type: 'inline:generate' }
  | { type: 'inline:submitted'; username: string; password: string }
  | { type: 'inline:offer' }
  | { type: 'inline:answer'; save: boolean }
  | { type: 'inline:unlock' }
  | { type: 'passkey:begin'; kind: 'create' | 'get'; options: unknown }
  | { type: 'passkey:finish'; requestId: string; credentialId?: string }

/** A content script's question. The page's URL and tab come from the browser
 *  (the sender), never from the message. */
async function handleContent(req: ContentRequest, tab: chrome.tabs.Tab): Promise<unknown> {
  const url = tab.url ?? ''
  const tabId = tab.id!
  const server = await getServer()
  // Never on the Vault server's own pages: the master password is typed there.
  const ours = !!server && (() => { try { return new URL(url).origin === server.url } catch { return true } })()
  if (req.type === 'inline:hello') return { active: !ours && (await inlineOn()) }
  if (req.type === 'passkey:begin') { await lockIfIdle(); return passkeyBegin(req, tab, ours) }
  if (req.type === 'passkey:finish') { await lockIfIdle(); return ours ? fail('NotAllowedError', 'Not here.') : passkeyFinish(req, tab) }
  if (ours) return null
  await lockIfIdle()
  const unlocked = !!(await getUnlocked())
  switch (req.type) {
    case 'inline:list': {
      if (!unlocked) return { locked: true }
      await touch()
      const { matches, items: list } = await listItems(url)
      const byId = new Map(list.map((i) => [i.id, i]))
      return { matches: matches.map((id) => byId.get(id)!).map((i) => ({ id: i.id, name: i.name, username: i.username })) }
    }
    case 'inline:fill': if (!unlocked) return { locked: true }; await touch(); return fill(req.id, tabId)
    case 'inline:generate': {
      const g = (await getUnlocked())?.generator ?? DEFAULT_PREFS.generator
      return { password: generateFromPrefs(g, WORDS) }
    }
    case 'inline:submitted': {
      // Locked: nothing is kept. Unlocked: an offer, held in session memory.
      if (!unlocked || !req.password || req.password.length > 1024) return {}
      const work = (async () => {
        const o = await offerFor(url, req.username.slice(0, 512), req.password)
        await setPending(tabId, o)
        return o
      })()
      submitting.set(tabId, work)
      const offer = await work.finally(() => { if (submitting.get(tabId) === work) submitting.delete(tabId) })
      return offer ? { offer: { kind: offer.kind, host: offer.host, username: offer.username, ...(offer.name ? { name: offer.name } : {}) } } : {}
    }
    case 'inline:offer': {
      await submitting.get(tabId)?.catch(() => {})
      const p = await pendingFor(tabId)
      // Only on the site it was captured on (or the same site's next page).
      if (!p || !unlocked || !matchSite(p.url, url)) return {}
      return { offer: { kind: p.kind, host: p.host, username: p.username, ...(p.name ? { name: p.name } : {}) } }
    }
    case 'inline:answer': {
      const p = await pendingFor(tabId)
      if (!req.save) { await setPending(tabId, null); return { ok: true } }
      // Kept until it is saved, so a save that fails can be tried again.
      if (!unlocked) return { error: 'Vault is locked, so this was not saved. Unlock it, then sign in here again.' }
      if (!p || !matchSite(p.url, url)) return { error: 'Too much time passed, so this was not saved. Sign in here again to be asked again.' }
      await touch()
      try { await answer(p) } catch (err) { return { error: err instanceof Error ? err.message : 'It was not saved. Try again.', again: !(err instanceof Locked) } }
      await setPending(tabId, null)
      return { ok: true }
    }
    case 'inline:unlock': await chrome.action.openPopup().catch(() => {}); return { ok: true }
  }
}

// This extension's own pages may ask anything; its inline content script,
// in the top frame of a tab, only the inline questions. A web page cannot
// message it at all (no externally_connectable).
chrome.runtime.onMessage.addListener((message: Request | ContentRequest, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false
  const reply = (p: Promise<unknown>) => p.then(
    (result) => sendResponse({ result } satisfies Wire<unknown>),
    (err: unknown) => sendResponse({ error: err instanceof Error ? err.message : 'Something went wrong.', locked: err instanceof Locked } satisfies Wire<unknown>),
  )
  if (sender.tab?.id !== undefined && sender.frameId === 0 && (message.type.startsWith('inline:') || message.type.startsWith('passkey:')) && !sender.url?.startsWith(chrome.runtime.getURL(''))) {
    reply(handleContent(message as ContentRequest, sender.tab))
    return true
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false
  reply(handle(message as Request))
  return true
})

// Keep the inline script's registration in step with the setting, and with
// the permission, which the person can withdraw in the browser's settings.
async function syncInline() {
  const allowed = await chrome.permissions.contains({ origins: INLINE_ORIGINS })
  await setInline((await inlineOn()) && allowed).catch(() => {})
  await setPasskeys((await passkeysOn()) && allowed).catch(() => {})
}
chrome.runtime.onStartup.addListener(() => void syncInline())
chrome.runtime.onInstalled.addListener(() => void syncInline())
chrome.permissions.onRemoved.addListener(() => void syncInline())


// The fill shortcut: the best match for the page, if there is one.
chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'fill-login' || !tab?.id || !tab.url) return
  void (async () => {
    await lockIfIdle()
    if (!(await getUnlocked())) { await chrome.action.openPopup().catch(() => {}); return }
    await touch()
    const { matches } = await listItems(tab.url)
    if (matches[0]) await fill(matches[0], tab.id!)
  })().catch(() => {})
})

// Idle lock: the account's limit, checked every minute.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'idle') return
  void (async () => {
    if (!(await getUnlocked())) { await chrome.alarms.clear('idle'); return }
    await lockIfIdle()
  })()
})
