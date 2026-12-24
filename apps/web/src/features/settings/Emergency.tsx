// Emergency access: people you trust who can request a read-only view of
// your vault, opened after a waiting period unless you reject it — and the
// vaults you can request yourself. Your vault key is sealed to a contact only
// after you confirm their fingerprint.

import { readField, typeSpec } from '@vault/core'

import { byName } from '../../lib/sort.js'
import { useCallback, useEffect, useState } from 'react'

import { type EntryContent, Keyring, fromBase64Url, openEmergencyKey, openEntry, openVaults, sealEmergencyKey } from '@vault/crypto'

import { type EmergencyGrant, type EmergencyTrust, api } from '../../lib/api.js'
import * as session from '../../lib/session.js'
import { fingerprintOf } from '../orgs/trust.js'
import { IconAlert, IconCheck, IconDownload, IconPlus, IconSearch, IconShield, IconUsers } from '../../ui/icons.js'
import { href, navigate } from '../../lib/router.js'
import { LoadFailed, ConfirmButton, CopyButton, useToast } from '../../ui/kit.js'
import { myIdentity } from '../orgs/model.js'
import { EmptyState } from '../admin/common.js'
import { FieldView, SecretRow, TextRow } from '../vault/fields.js'
import { Notes } from '../vault/EntryDetail.js'
import { describeSize, saveAttachment } from '../../lib/attachments.js'
import { when as fmtWhen } from '../../lib/format.js'

const STATUS: Record<string, string> = {
  invited: 'Invited — has not accepted', accepted: 'Accepted — confirm their fingerprint', confirmed: 'Ready', requested: 'Has requested access',
  approved: 'Has access', rejected: 'No access — you rejected or stopped it',
}
const when = (iso: string | null) => (iso ? fmtWhen(iso) : '')

/** Asking someone to be a trusted contact, on a page of its own. */
export function AddContact({ state, onClose }: { state: session.Unlocked; onClose: () => void }) {
  const toast = useToast()
  const [form, setForm] = useState({ email: '', label: '', fromName: state.email.split('@')[0]!, waitDays: 7 })
  const [busy, setBusy] = useState(false)
  return (
    <form className="settings-card" aria-label="Add a trusted contact" onSubmit={async (e) => {
      e.preventDefault()
      setBusy(true)
      try {
        await api.emergency.create(await session.token(), { ...form, email: form.email.trim(), label: form.label.trim() || form.email.split('@')[0]!, fromName: form.fromName.trim() })
        toast('Invited. They will see it when they sign in.')
        onClose()
      } catch (err) { toast(err instanceof Error ? err.message : 'That did not work.', 'error'); setBusy(false) }
    }}>
      <div className="grid-2">
        <div className="field"><label htmlFor="em-email">Their email</label><input id="em-email" type="email" required autoFocus value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div className="field"><label htmlFor="em-label">Their name (for you)</label><input id="em-label" maxLength={80} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
        <div className="field"><label htmlFor="em-from">Your name (for them)</label><input id="em-from" required maxLength={80} value={form.fromName} onChange={(e) => setForm({ ...form, fromName: e.target.value })} /></div>
        <div className="field"><label htmlFor="em-wait">Waiting period</label>
          <select id="em-wait" value={form.waitDays} onChange={(e) => setForm({ ...form, waitDays: Number(e.target.value) })}>
            {[1, 2, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
          </select>
          <p className="hint">How long you have to reject a request before they can read your vault.</p>
        </div>
      </div>
      <div className="settings-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" type="submit" disabled={busy || !form.email.trim()}>Add trusted contact</button>
      </div>
    </form>
  )
}

export function Emergency({ state, onAdd }: { state: session.Unlocked; onAdd: () => void }) {
  const toast = useToast()
  const [grants, setGrants] = useState<EmergencyGrant[]>([])
  const [trust, setTrust] = useState<{ invitations: { id: string; fromName: string; waitDays: number }[]; grants: EmergencyTrust[] }>({ invitations: [], grants: [] })
  const [confirming, setConfirming] = useState<{ g: EmergencyGrant; fp: string } | null>(null)

  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const t = await session.token()
      const [a, b] = await Promise.all([api.emergency.mine(t), api.emergency.trusted(t)])
      setGrants(a.grants); setTrust(b); setLoaded(true)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load your trusted contacts.') }
  }, [])
  useEffect(() => { void load() }, [load])
  const act = async (fn: (t: string) => Promise<unknown>, done: string) => {
    try { await fn(await session.token()); toast(done); await load() } catch (err) { toast(err instanceof Error ? err.message : 'That did not work.', 'error') }
  }
  const trustedBy = trust.invitations.length + trust.grants.length

  return (<>
    <section className="settings-card" aria-labelledby="s-emergency">
      <div className="settings-card-head entity-head"><IconShield size={18} /><h2 id="s-emergency">Your trusted contacts</h2>
        <button type="button" className="btn btn-primary btn-sm" onClick={onAdd}><IconPlus size={15} />Add a trusted contact</button></div>
      <p className="muted small">Choose people who can see your vault if something happens to you. They ask; if you do not reject within the waiting period, they get a read-only view. Nobody else — not the server's owner — can.</p>

      {error ? <LoadFailed error={error} onRetry={load} /> : null}
      {!loaded ? (error ? null : <p className="muted small">Loading…</p>) : grants.length === 0 ? (
        // F2: the same empty state as every other list; its one action is the button above.
        <EmptyState icon={<IconShield size={26} />} title="No trusted contacts yet">Someone you add can ask to see your vault, read only. You have the waiting period to say no.</EmptyState>
      ) : (
        <ul className="device-list">
          {grants.map((g) => (
            <li key={g.id} className="device-row">
              <div className="device-text">
                <span className="device-name">{g.label}</span>
                <span className="muted small">{STATUS[g.status] ?? g.status} · waits {g.waitDays} day{g.waitDays === 1 ? '' : 's'}{g.status === 'requested' ? ` · opens ${when(g.opensAt)}` : ''}</span>
              </div>
              <div className="device-actions">
                {g.status === 'accepted' && g.granteePublicKey ? <button className="btn btn-primary btn-sm" onClick={async () => setConfirming({ g, fp: await fingerprintOf(g.granteePublicKey!, g.granteeSigningKey ?? null) })}>Confirm…</button> : null}
                {g.status === 'requested' ? <>
                  <button className="btn btn-danger btn-sm" onClick={() => act((t) => api.emergency.reject(t, g.id), 'Request rejected')}>Reject</button>
                  <ConfirmButton className="btn btn-secondary btn-sm" label="Approve now" danger={false} confirm="Yes, give access now"
                    message={`Let ${g.label} read your whole vault now, without waiting until ${when(g.opensAt)}? You can stop it later, but not take back what they have seen.`}
                    onConfirm={() => act((t) => api.emergency.approve(t, g.id), 'Access approved')} />
                </> : null}
                {g.status === 'approved' ? <button className="btn btn-danger btn-sm" onClick={() => act((t) => api.emergency.reject(t, g.id), `${g.label} can no longer see your vault`)}>Stop access</button> : null}
                <ConfirmButton className="btn btn-secondary btn-sm" label="Remove" ariaLabel={`Remove ${g.label}`} confirm="Yes, remove"
                  message={`Remove ${g.label} as a trusted contact? They will not be able to reach your vault in an emergency.`}
                  onConfirm={() => act((t) => api.emergency.revoke(t, g.id), 'Removed')} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {grants.some((g) => g.status === 'requested') ? <p className="alert alert-warn"><IconAlert size={16} />Someone has requested emergency access to your vault. If you did not expect it, reject it now.</p> : null}

      {confirming ? (
        <div className="confirm" role="group" aria-label="Confirm contact">
          <p><strong>Confirm {confirming.g.label}</strong> only if they read you exactly this fingerprint (shown on their own Emergency access page), on a call or in person:</p>
          <p className="fingerprint"><code>{confirming.fp}</code></p>
          <div className="confirm-actions">
            <button className="btn btn-secondary btn-sm" onClick={() => setConfirming(null)}>Cancel</button>
            <button className="btn btn-primary btn-sm" onClick={async () => {
              const g = confirming.g
              await act(async (t) => api.emergency.confirm(t, g.id, await sealEmergencyKey(fromBase64Url(g.granteePublicKey!), state.vaultKey, g.id)), `${g.label} can now request access`)
              setConfirming(null)
            }}><IconCheck size={15} />It matches — confirm</button>
          </div>
        </div>
      ) : null}
    </section>

    <section className="settings-card" aria-labelledby="s-trusted-by">
      <div className="settings-card-head"><IconUsers size={18} /><h2 id="s-trusted-by">People who trust you</h2></div>
      <p className="muted small">Vaults others have left to you. You can ask to see one; it opens, read only, after their waiting period unless they reject the request.</p>
      {loaded && !trustedBy ? <EmptyState icon={<IconUsers size={26} />} title="Nobody has named you yet">When someone adds you as a trusted contact, their vault is listed here.</EmptyState> : null}
      {trustedBy ? (
        <ul className="device-list">
          {trust.invitations.map((i) => (
            <li key={i.id} className="device-row">
              <div className="device-text"><span className="device-name">{i.fromName}</span><span className="muted small">Asks you to be their trusted contact. If you accept and they confirm you, you can request their vault; it opens {i.waitDays} day{i.waitDays === 1 ? '' : 's'} later unless they reject it.</span></div>
              <div className="device-actions">
                <button className="btn btn-secondary btn-sm" aria-label={`Decline ${i.fromName}`} onClick={() => act((t) => api.emergency.decline(t, i.id), 'Declined. They have been told.')}>Decline</button>
                <button className="btn btn-primary btn-sm" onClick={() => act((t) => api.emergency.accept(t, i.id), 'Accepted. They will confirm your fingerprint.')}>Accept</button>
              </div>
            </li>
          ))}
          {trust.grants.map((g) => (
            <li key={g.id} className="device-row">
              <div className="device-text"><span className="device-name">{g.fromName}</span>
                <span className="muted small">{g.status === 'accepted' ? 'Waiting for them to confirm you' : g.status === 'requested' ? `Requested · opens ${when(g.opensAt)} unless they reject it` : g.status === 'approved' ? 'Access open' : g.status === 'rejected' ? 'They rejected your request, or ended your access' : 'You can request access'}</span></div>
              <div className="device-actions">
              {g.status === 'confirmed' || g.status === 'rejected' ? <ConfirmButton label="Request access" danger={false} confirm="Yes, request it"
                  message={`Request access to ${g.fromName}'s vault? They will see the request.`}
                  onConfirm={() => act((t) => api.emergency.request(t, g.id), 'Requested')} /> : null}
              {g.status === 'approved' ? <a className="btn btn-primary btn-sm" href={href({ name: 'settings', tab: 'emergency', vault: g.id })} onClick={(e) => { e.preventDefault(); navigate(href({ name: 'settings', tab: 'emergency', vault: g.id })) }}>Open (read only)</a> : null}
              <ConfirmButton className="btn btn-secondary btn-sm" label="Leave" ariaLabel={`Stop being a contact for ${g.fromName}`} confirm="Yes, leave"
                message={`Stop being ${g.fromName}'s trusted contact? You will not be able to reach their vault in an emergency. They will be told.`}
                onConfirm={() => act((t) => api.emergency.decline(t, g.id), 'Done. They have been told.')} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {trust.grants.some((g) => g.status === 'accepted') ? <MyFingerprint vaultKey={state.vaultKey} /> : null}
    </section>
  </>)
}

/** A vault someone left to the person, on a page of its own: opened in this
 *  browser with the key they sealed to this person, read only. */
export function EmergencyVault({ state, id }: { state: session.Unlocked; id: string }) {
  const [view, setView] = useState<Viewing | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setError('')
    void (async () => {
      try {
        const t = await session.token()
        const g = (await api.emergency.trusted(t)).grants.find((x) => x.id === id)
        if (!g) throw new Error('This vault is not open to you: you may have left, or been removed as their trusted contact.')
        if (g.status !== 'approved') throw new Error(g.status === 'requested' ? `It opens ${when(g.opensAt)} unless they reject the request.` : 'Access to this vault is not open.')
        const me = await myIdentity(state.vaultKey)
        const v = await api.emergency.vault(t, g.id)
        const key = await openEmergencyKey(me.privateKey, me.publicKey, v.keyBlob, g.id)
        // Their other vaults open with their vault key, which is what was handed over.
        const ring = new Keyring(key, await openVaults(v.vaults ?? [], key))
        const all = await Promise.all(v.entries.map(async (e) => {
          const k = ring.keyFor(e.vaultId)
          try { return k ? { ...(await openEntry(e.id, e.blob, k)), id: e.id } : null } catch { return null }
        }))
        const entries = all.filter((e): e is EntryContent & { id: string } => e !== null)
        entries.sort(byName)
        if (live) setView({ id: g.id, from: g.fromName, entries, unreadable: all.length - entries.length })
      } catch (err) { if (live) setError(err instanceof Error ? err.message : 'Could not open it.') }
    })()
    return () => { live = false }
  }, [id, state.vaultKey, attempt])
  if (error) return <LoadFailed error={error} onRetry={() => setAttempt((a) => a + 1)} />
  if (!view) return <p className="muted small">Opening…</p>
  return <VaultView view={view} />
}

/** Shown while someone still has to confirm you: the fingerprint they will
 *  ask you to read out, right where you need it. */
function MyFingerprint({ vaultKey }: { vaultKey: Uint8Array }) {
  const [fp, setFp] = useState('')
  useEffect(() => { void myIdentity(vaultKey).then((i) => setFp(i.fingerprint)).catch(() => {}) }, [vaultKey])
  if (!fp) return null
  return (
    <div className="my-fingerprint">
      <p className="muted small">They will check this fingerprint with you before confirming. Read it to them in person or on a call:</p>
      <div className="fingerprint"><code>{fp}</code><CopyButton value={fp} label="Fingerprint" /></div>
    </div>
  )
}

interface Viewing { id: string; from: string; entries: (EntryContent & { id: string })[]; unreadable: number }

/** Someone else's vault, read only: everything each item holds, since what is
 *  needed in an emergency may be a card, a policy number or a scanned file. */
function VaultView({ view }: { view: Viewing }) {
  const toast = useToast()
  const [find, setFind] = useState('')
  const q = find.trim().toLowerCase()
  const shown = q ? view.entries.filter((e) => [e.name, e.username, e.url, ...e.tags].some((x) => x?.toLowerCase().includes(q))) : view.entries
  return (
    <section className="settings-card emergency-view" aria-label={`${view.from}'s vault`}>
      <div className="settings-card-head"><h2>{view.from}'s vault</h2><span className="pill">Read only</span></div>
      {view.unreadable ? <p className="alert alert-warn"><IconAlert size={16} />{view.unreadable === 1 ? '1 item could not be opened and is not shown.' : `${view.unreadable} items could not be opened and are not shown.`}</p> : null}
      {view.entries.length > 5 ? (
        <label className="search-field"><IconSearch size={16} />
          <input type="search" placeholder={`Search ${view.entries.length} items`} aria-label={`Search ${view.from}'s vault`} value={find} onChange={(e) => setFind(e.target.value)} /></label>
      ) : null}
      {view.entries.length === 0 && !view.unreadable ? <p className="muted small">Their vault is empty.</p> : null}
      {q && shown.length === 0 ? <p className="muted small">No item matches.</p> : null}
      {shown.map((e) => (
        <details key={e.id} className="emergency-entry">
          <summary>{e.name || 'Untitled'} <span className="muted small">{typeSpec(e.type).label}{e.username ? ` · ${e.username}` : ''}</span></summary>
          <div className="fields">
            {typeSpec(e.type).fields.map((f) => <FieldView key={f.key} spec={f} value={readField(e, f)} entryType={e.type} />)}
            {e.customFields.map((c, i) => c.hidden ? <SecretRow key={`c${i}`} label={c.label || 'Hidden field'} value={c.value} /> : <TextRow key={`c${i}`} label={c.label || 'Field'} value={c.value} />)}
          </div>
          {e.attachments?.length ? (
            <ul className="attachment-list">
              {e.attachments.map((a) => (
                <li key={a.id}><span className="truncate">{a.name}</span><span className="muted small">{describeSize(a.size)}</span>
                  <button className="btn btn-ghost btn-sm" aria-label={`Download ${a.name}`} onClick={() => {
                    void saveAttachment(a, (t, fileId) => api.emergency.attachment(t, view.id, fileId)).catch((err: unknown) => toast(err instanceof Error ? err.message : 'Could not open the file.', 'error'))
                  }}><IconDownload size={14} />Download</button></li>
              ))}
            </ul>
          ) : null}
          {e.notes ? <Notes text={e.notes} /> : null}
        </details>
      ))}
    </section>
  )
}
