// An organization's permission sets: the list, and a page to make or change one.

import { useState } from 'react'

import { type PermissionSet, type SharePermission, api } from '../../lib/api.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconPlus, IconShield, IconX } from '../../ui/icons.js'
import { ConfirmButton, useToast } from '../../ui/kit.js'
import type { OrgView } from '../orgs/model.js'
import { describeSet, usePermissionSets } from '../orgs/Orgs.js'
import { BackLink } from './OrgEntities.js'

/** The console's Permission sets section (decisions/0032, 2b): the built-in
 *  sets, and custom ones an admin makes from the same rights. */
export function PermissionSets({ org, item, go }: { org: OrgView; item: string | null; go: (item: string | null) => void }) {
  const toast = useToast()
  const { sets, reload } = usePermissionSets(org.id)
  if (item) {
    const set = sets.find((x) => x.id === item && !x.builtin)
    if (item !== 'new' && !set) return <><BackLink label="All permission sets" go={go} /><p className="alert alert-info"><IconAlert size={16} />That permission set is gone, or still loading.</p></>
    return <PermissionSetForm key={item} org={org} set={set} go={go} onSaved={reload} />
  }
  return (
    <section className="settings-card org-card" aria-label={org.name}>
      <div className="settings-card-head entity-head"><IconShield size={18} /><h2>{sets.length} permission set{sets.length === 1 ? '' : 's'}</h2>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => go('new')}><IconPlus size={15} />New permission set</button></div>
      <ul className="device-list set-list">
        {sets.map((x) => (
          <li key={x.id} className="device-row set-row">
            <div className="device-text">
              <span className="device-name">{x.name}{x.builtin ? <span className="pill">Built in</span> : null}</span>
              <span className="muted small">{describeSet(x)}</span>
            </div>
            {x.builtin ? null : (
              <div className="device-actions">
                <button className="btn btn-secondary btn-sm" aria-label={`Edit ${x.name}`} onClick={() => go(x.id)}>Edit</button>
                <ConfirmButton className="icon-btn icon-danger" ariaLabel={`Remove ${x.name}`} label={<IconX size={15} />}
                  message={`Remove the permission set ${x.name}?`} confirm="Yes, remove"
                  onConfirm={async () => {
                    try { await api.orgs.deletePermissionSet(await session.token(), org.id, x.id); toast(`${x.name} removed`); await reload() }
                    catch (err) { toast(err instanceof Error ? err.message : 'Could not remove it.', 'error') }
                  }} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Making or changing a permission set, on a page of its own. */
function PermissionSetForm({ org, set, go, onSaved }: { org: OrgView; set: PermissionSet | undefined; go: (item: string | null) => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const [draft, setDraft] = useState(() => set
    ? { id: set.id, name: set.name, level: set.level, reveal: set.reveal, fill: set.fill, export: set.export }
    : { id: '', name: '', level: 'view' as SharePermission, reveal: true, fill: true, export: false })
  const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await api.orgs.putPermissionSet(await session.token(), org.id, { ...draft, id: draft.id || crypto.randomUUID(), name: draft.name.trim() })
      await onSaved()
      toast(`Saved ${draft.name.trim()}`)
      go(null)
    } catch (err) { toast(err instanceof Error ? err.message : 'Could not save it.', 'error'); setBusy(false) }
  }
  return (
    <>
      <BackLink label="All permission sets" go={go} />
      <header className="entity-title"><h1 id="set-title">{set ? `Edit ${set.name}` : 'New permission set'}</h1></header>
      <form className="settings-card entity-form" onSubmit={save} aria-labelledby="set-title">
        <div className="field"><label htmlFor="set-name">Name</label><input id="set-name" required autoFocus maxLength={80} placeholder="e.g. Auditor" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
        <fieldset className="field set-level set-options"><legend>Items</legend>
          {(['view', 'edit', 'manage'] as SharePermission[]).map((l) => (
            <label key={l} className="check"><input type="radio" name="set-level" checked={draft.level === l} onChange={() => setDraft({ ...draft, level: l })} />
              <span>{l === 'view' ? 'Open and use them' : l === 'edit' ? 'Add and change them' : 'Add and change them, and give access'}</span></label>
          ))}
        </fieldset>
        <fieldset className="field set-level set-options"><legend>Passwords and copies</legend>
          <label className="check"><input type="checkbox" checked={draft.reveal} onChange={(e) => setDraft({ ...draft, reveal: e.target.checked })} /><span>See and copy passwords (off: fill only)</span></label>
          <label className="check"><input type="checkbox" checked={draft.fill} onChange={(e) => setDraft({ ...draft, fill: e.target.checked })} /><span>Fill pages with the browser extension</span></label>
          <label className="check"><input type="checkbox" checked={draft.export} onChange={(e) => setDraft({ ...draft, export: e.target.checked })} /><span>Include items in organization backups</span></label>
        </fieldset>
        {set ? <p className="hint">Changing a set changes it for everyone it was given to.</p> : null}
        <div className="settings-actions"><button type="button" className="btn btn-secondary" onClick={() => go(null)}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy || !draft.name.trim()}>Save set</button></div>
      </form>
    </>
  )
}
