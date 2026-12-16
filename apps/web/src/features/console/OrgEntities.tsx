// Groups and collections of an organization, in the admin console (product
// review O2). Each has a list, a page of its own, and a page to make one:
// /app/console/org/<org>/groups, …/groups/<id>, …/groups/new, and the same for
// collections. No pop-ups: changes happen on the page, deletions are
// confirmed inline (a collection by typing its name, since its items go too).

import { useEffect, useState } from 'react'

import { type PermissionSet, type SharePermission, api } from '../../lib/api.js'
import { when } from '../../lib/format.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconArrowLeft, IconFolder, IconPlus, IconTrash, IconUser, IconUsers, IconX } from '../../ui/icons.js'
import { LoadFailed, useToast } from '../../ui/kit.js'
import { type OrgPeople, PERMISSION_LABEL, Requests, describeSet, usePermissionSets } from '../orgs/Orgs.js'
import { type OrgView, type Teams, legacySet } from '../orgs/model.js'

/** What someone, or a group, may do in a collection: changed in place. */
function SetPicker({ label, value, sets, onChange }: { label: string; value: string; sets: PermissionSet[]; onChange: (set: string) => Promise<void> }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  return (
    <select className="select-sm" aria-label={label} value={value} disabled={busy || !sets.length} onChange={async (e) => {
      setBusy(true)
      try { await onChange(e.target.value) }
      catch (err) { toast(err instanceof Error ? err.message : 'Could not change it.', 'error') }
      finally { setBusy(false) }
    }}>
      {sets.some((x) => x.id === value) ? null : <option value={value}>…</option>}
      {sets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
  )
}

export type Go = (item: string | null) => void

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function BackLink({ label, go }: { label: string; go: Go }) {
  return <button type="button" className="back-link entity-back" onClick={() => go(null)}><IconArrowLeft size={16} />{label}</button>
}

/** A name, on a page of its own: for a new group or collection. */
function NewEntity({ kind, placeholder, hint, go, create }: { kind: string; placeholder: string; hint: string; go: Go; create: (name: string) => Promise<string> }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <>
      <BackLink label={`All ${kind}s`} go={go} />
      <header className="entity-title"><h1 id="new-entity">New {kind}</h1></header>
      <form className="settings-card entity-form" aria-labelledby="new-entity" onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try { const id = await create(name.trim()); toast(`${kind[0]!.toUpperCase()}${kind.slice(1)} created`); go(id) }
        catch (err) { toast(err instanceof Error ? err.message : 'Could not create it.', 'error'); setBusy(false) }
      }}>
        <div className="field">
          <label htmlFor="entity-name">Name</label>
          <input id="entity-name" required autoFocus maxLength={80} placeholder={placeholder} aria-label={`New ${kind} name`} value={name} onChange={(e) => setName(e.target.value)} />
          <p className="hint">{hint}</p>
        </div>
        <div className="settings-actions">
          <button type="button" className="btn btn-secondary" onClick={() => go(null)}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? <span className="spinner" /> : <IconPlus size={16} />}Create {kind}</button>
        </div>
      </form>
    </>
  )
}

/** A destructive action, confirmed on the page rather than in a pop-up. With
 *  `typeName`, the name has to be typed, for actions that cannot be undone. */
function DangerZone({ title, body, action, typeName, onConfirm }: { title: string; body: string; action: string; typeName?: string; onConfirm: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <section className="settings-card danger-zone" aria-label={title}>
      <div className="settings-card-head"><IconTrash size={18} /><h2>{title}</h2></div>
      <p className="muted small">{body}</p>
      {asking ? (
        <div className="danger-confirm">
          {typeName ? (
            <div className="field">
              <label htmlFor="danger-type">Type <strong>{typeName}</strong> to confirm</label>
              <input id="danger-type" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </div>
          ) : null}
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" onClick={() => { setAsking(false); setTyped('') }}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={busy || (typeName !== undefined && typed.trim() !== typeName)}
                    onClick={async () => { setBusy(true); try { await onConfirm() } finally { setBusy(false) } }}>{busy ? <span className="spinner" /> : null}{action}</button>
          </div>
        </div>
      ) : <div className="settings-actions settings-actions-left"><button type="button" className="btn btn-danger-ghost" onClick={() => setAsking(true)}>{action}…</button></div>}
    </section>
  )
}

// ── Groups ──────────────────────────────────────────────────────────────

export function GroupsSection({ org, teams, people, item, go }: { org: OrgView; teams: Teams; people: OrgPeople; item: string | null; go: Go }) {
  if (item === 'new') {
    return <NewEntity kind="group" placeholder="e.g. Engineering" go={go}
                      hint="A group gives a whole team access to collections at once. Add people to it next."
                      create={async (name) => { const id = await teams.createGroup(org.id, name); await people.reload(); return id }} />
  }
  if (item) return <GroupPage org={org} teams={teams} people={people} id={item} go={go} />

  const { groups, members } = people
  const label = (u: string) => members.find((m) => m.userId === u)?.label ?? 'Member'
  return (
    <section className="settings-card org-card" aria-label={org.name}>
      <div className="settings-card-head entity-head"><IconUsers size={18} /><h2>{plural(groups.length, 'group')}</h2>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => go('new')}><IconPlus size={15} />New group</button></div>
      {groups.length === 0 ? <p className="muted small">No groups yet. A group gives a whole team access to collections at once: people added to it get its collections; removing them retires their copies of the keys.</p> : (
        <ul className="entity-list">
          {groups.map((g) => (
            <li key={g.id}>
              <button type="button" className="entity-row" onClick={() => go(g.id)} aria-label={`Open ${g.name}`}>
                <span className="entity-icon" aria-hidden="true"><IconUsers size={16} /></span>
                <span className="entity-text">
                  <span className="entity-name">{g.name}</span>
                  <span className="muted small">{g.members.length ? g.members.slice(0, 4).map(label).join(', ') + (g.members.length > 4 ? ` and ${g.members.length - 4} more` : '') : 'No members yet'}</span>
                </span>
                <span className="entity-stats muted small">{plural(g.members.length, 'member')} · {plural(g.collections.length, 'collection')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function GroupPage({ org, teams, people, id, go }: { org: OrgView; teams: Teams; people: OrgPeople; id: string; go: Go }) {
  const toast = useToast()
  const { sets } = usePermissionSets(org.id)
  const g = people.groups.find((x) => x.id === id)
  const [adding, setAdding] = useState('')
  const [collId, setCollId] = useState('')
  const [setId, setSetId] = useState('viewer')
  if (!g) return <><BackLink label="All groups" go={go} /><p className="alert alert-info"><IconAlert size={16} />That group is gone, or still loading.</p></>
  const label = (u: string) => people.members.find((m) => m.userId === u)?.label ?? 'Member'
  const colls = teams.collections.filter((c) => c.orgId === org.id)
  const collName = (cid: string) => colls.find((c) => c.id === cid)?.name ?? 'A collection'
  const canGive = colls.filter((c) => c.permission === 'manage' && !g.collections.some((x) => x.collectionId === c.id))
  const after = async () => { await people.reload(); await teams.load() }
  return (
    <>
      <BackLink label="All groups" go={go} />
      <header className="entity-title"><span className="entity-icon entity-icon-lg" aria-hidden="true"><IconUsers size={20} /></span>
        <div><h1>{g.name}</h1><p className="muted small">{plural(g.members.length, 'member')} · {plural(g.collections.length, 'collection')}</p></div></header>

      <section className="settings-card" aria-labelledby="g-members">
        <div className="settings-card-head"><IconUser size={18} /><h2 id="g-members">Members</h2></div>
        {g.members.length === 0 ? <p className="muted small">Nobody yet. People added here get the group's collections.</p> : (
          <ul className="entity-people">
            {g.members.map((u) => (
              <li key={u}><span>{label(u)}</span>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${label(u)} from ${g.name}`} onClick={async () => {
                  try {
                    const r = await api.orgs.removeFromGroup(await session.token(), org.id, g.id, u)
                    await teams.load()
                    for (const cid of r.rotationNeeded) { try { await teams.rotate(cid) } catch { /* stays marked */ } }
                    toast(`${label(u)} removed from ${g.name}`); await after()
                  } catch (err) { toast(err instanceof Error ? err.message : 'Could not remove.', 'error') }
                }}><IconX size={14} />Remove</button></li>
            ))}
          </ul>
        )}
        <form className="entity-add" onSubmit={async (e) => {
          e.preventDefault()
          const m = people.members.find((x) => x.userId === adding)
          if (!m) return
          try {
            const r = await teams.addToGroup(org.id, g.id, m.userId, m.publicKey)
            toast(r.skipped ? `${m.label} added; ${r.skipped} collection(s) need someone who can manage them to share` : `${m.label} added to ${g.name}`)
            setAdding(''); await after()
          } catch (err) { toast(err instanceof Error ? err.message : 'Could not add.', 'error') }
        }}>
          <div className="field"><label htmlFor="g-add">Add a member</label>
            <select id="g-add" aria-label={`Add to ${g.name}`} value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Choose someone…</option>
              {people.members.filter((m) => m.status === 'confirmed' && !g.members.includes(m.userId)).map((m) => <option key={m.userId} value={m.userId}>{m.label}</option>)}
            </select></div>
          <button className="btn btn-secondary" type="submit" disabled={!adding}><IconPlus size={15} />Add</button>
        </form>
      </section>

      <section className="settings-card" aria-labelledby="g-colls">
        <div className="settings-card-head"><IconFolder size={18} /><h2 id="g-colls">Collections</h2></div>
        {g.collections.length === 0 ? <p className="muted small">This group opens no collection yet.</p> : (
          <ul className="entity-people">
            {g.collections.map((x) => (
              <li key={x.collectionId}><span>{collName(x.collectionId)}</span>
                <span className="entity-actions">
                {colls.find((c) => c.id === x.collectionId)?.permission === 'manage' ? <>
                <SetPicker label={`What ${g.name} may do in ${collName(x.collectionId)}`} sets={sets} value={x.set ?? legacySet(x.permission, x.hidePasswords)}
                           onChange={async (set) => { await teams.grantGroup(x.collectionId, g.id, set); toast(`${g.name}: ${sets.find((s) => s.id === set)?.name ?? set} in ${collName(x.collectionId)}`); await after() }} />
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Take ${collName(x.collectionId)} away from ${g.name}`} onClick={async () => {
                  try { await teams.revokeGroup(x.collectionId, g.id); toast(`${g.name} no longer opens ${collName(x.collectionId)}`); await after() }
                  catch (err) { toast(err instanceof Error ? err.message : 'Could not change it.', 'error') }
                }}><IconX size={14} />Remove</button></> : <span className="muted small">{sets.find((s) => s.id === (x.set ?? legacySet(x.permission, x.hidePasswords)))?.name ?? PERMISSION_LABEL[x.permission as SharePermission]}</span>}
                </span></li>
            ))}
          </ul>
        )}
        {canGive.length ? (
          <form className="entity-add" onSubmit={async (e) => {
            e.preventDefault()
            try { await teams.grantGroup(collId, g.id, setId); toast(`${g.name} can open ${collName(collId)}`); setCollId(''); await after() }
            catch (err) { toast(err instanceof Error ? err.message : 'Could not share.', 'error') }
          }}>
            <div className="field"><label htmlFor="g-coll">Give a collection</label>
              <select id="g-coll" value={collId} onChange={(e) => setCollId(e.target.value)}>
                <option value="">Choose a collection…</option>
                {canGive.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
            <div className="field"><label htmlFor="g-set">With</label>
              <select id="g-set" value={setId} onChange={(e) => setSetId(e.target.value)}>
                {sets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
            <button className="btn btn-secondary" type="submit" disabled={!collId}><IconPlus size={15} />Give</button>
          </form>
        ) : null}
      </section>

      <DangerZone title="Delete this group" action="Delete group"
                  body="Its members keep any access given to them directly; access that came only through this group ends, and those collections are re-keyed."
                  onConfirm={async () => {
                    try { await teams.deleteGroup(org.id, g.id); await people.reload(); toast(`${g.name} deleted`); go(null) }
                    catch (err) { toast(err instanceof Error ? err.message : 'Could not delete it.', 'error') }
                  }} />
    </>
  )
}

// ── Collections ─────────────────────────────────────────────────────────

export function CollectionsSection({ org, teams, people, item, go }: { org: OrgView; teams: Teams; people: OrgPeople; item: string | null; go: Go }) {
  if (item === 'new') {
    return <NewEntity kind="collection" placeholder="e.g. Finance" go={go}
                      hint="A collection is a shared folder: items moved into it are encrypted to everyone you give it to. Give people and groups access next."
                      create={(name) => teams.createCollection(org.id, name)} />
  }
  if (item) return <CollectionPage org={org} teams={teams} people={people} id={item} go={go} />

  const colls = teams.collections.filter((c) => c.orgId === org.id)
  return (
    <section className="settings-card org-card" aria-label={org.name}>
      <div className="settings-card-head entity-head"><IconFolder size={18} /><h2>{plural(colls.length, 'collection')}</h2>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => go('new')}><IconPlus size={15} />New collection</button></div>
      <Requests org={org} teams={teams} members={people.members} />
      {colls.length === 0 ? <p className="muted small">No collections yet. A collection is a shared folder: items moved into it are encrypted to everyone you give it to.</p> : (
        <ul className="entity-list">
          {colls.map((c) => {
            const viaGroups = people.groups.filter((g) => g.collections.some((x) => x.collectionId === c.id)).length
            return (
              <li key={c.id}>
                <button type="button" className="entity-row" onClick={() => go(c.id)} aria-label={`Open ${c.name}`}>
                  <span className="entity-icon" aria-hidden="true"><IconFolder size={16} /></span>
                  <span className="entity-text">
                    <span className="entity-name">{c.name}
                      {c.rotationNeeded ? <span className="pill pill-danger">Key rotation due</span> : null}
                      {c.untrusted ? <span className="pill pill-danger">Key not trusted</span> : null}</span>
                    <span className="muted small">{c.permission ? `You: ${PERMISSION_LABEL[c.permission]}` : 'You have no access'}{viaGroups ? ` · ${plural(viaGroups, 'group')}` : ''}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function CollectionPage({ org, teams, people, id, go }: { org: OrgView; teams: Teams; people: OrgPeople; id: string; go: Go }) {
  const toast = useToast()
  const { sets } = usePermissionSets(org.id)
  const c = teams.collections.find((x) => x.id === id && x.orgId === org.id)
  const [access, setAccess] = useState<{ userId: string; set: string; permission: SharePermission; hidePasswords: boolean; viaGroup?: string | null; until?: string }[] | null>(null)
  const [accessError, setAccessError] = useState('')
  const [who, setWho] = useState('')
  const [setId, setSetId] = useState('viewer')
  const [renaming, setRenaming] = useState<string | null>(null)
  const load = async () => {
    if (c?.permission !== 'manage') { setAccess([]); return }
    try { setAccess((await api.orgs.access(await session.token(), org.id, id)).access); setAccessError('') }
    catch (err) { setAccessError(err instanceof Error ? err.message : 'Could not load it.') }
  }
  useEffect(() => { void load() }, [id, c?.permission, c?.keyVersion])
  if (!c) return <><BackLink label="All collections" go={go} /><p className="alert alert-info"><IconAlert size={16} />That collection is gone, or still loading.</p></>

  const manage = c.permission === 'manage'
  const setName = (sid: string) => sets.find((x) => x.id === sid)?.name ?? sid
  const chosen = sets.find((x) => x.id === setId)
  const groupsWith = people.groups.filter((g) => g.collections.some((x) => x.collectionId === c.id))
  const label = (u: string) => people.members.find((m) => m.userId === u)?.label ?? 'Member'
  const after = async () => { await load(); await teams.load(); await people.reload() }

  return (
    <>
      <BackLink label="All collections" go={go} />
      <header className="entity-title"><span className="entity-icon entity-icon-lg" aria-hidden="true"><IconFolder size={20} /></span>
        <div>
          {renaming !== null ? (
            <form className="entity-rename" onSubmit={async (e) => {
              e.preventDefault()
              try { await teams.renameCollection(c.id, renaming.trim()); toast('Collection renamed'); setRenaming(null) }
              catch (err) { toast(err instanceof Error ? err.message : 'Could not rename it.', 'error') }
            }}>
              <input aria-label="Collection name" required maxLength={80} autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRenaming(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={!renaming.trim()}>Save</button>
            </form>
          ) : <h1>{c.name}{manage ? <button type="button" className="link entity-rename-link" onClick={() => setRenaming(c.name)}>Rename</button> : null}</h1>}
          <p className="muted small">{c.permission ? `You: ${PERMISSION_LABEL[c.permission]}` : 'You have no access'}{access && manage ? ` · ${plural(access.length, 'person', 'people')} can open it` : ''}</p>
        </div></header>

      {c.rotationNeeded && manage ? (
        <p className="alert alert-warn"><IconAlert size={16} /><span>Someone lost access, and their copy of the key should be retired.
          <button type="button" className="btn btn-primary btn-sm entity-inline-btn" onClick={async () => { try { await teams.rotate(c.id); toast(`${c.name}: key rotated`) } catch (err) { toast(err instanceof Error ? err.message : 'Could not rotate.', 'error') } }}>Rotate key now</button></span></p>
      ) : null}

      <Requests org={org} teams={teams} members={people.members} collectionId={c.id} />

      {manage ? (
        <section className="settings-card" aria-labelledby="c-access">
          <div className="settings-card-head"><IconUser size={18} /><h2 id="c-access">Who can open it</h2></div>
          {accessError ? <LoadFailed error={`Who can open it could not be loaded. ${accessError}`} onRetry={load} /> : !access ? <div className="skeleton" /> : access.length === 0 ? <p className="muted small">Nobody yet.</p> : (
            <ul className="entity-people">
              {access.map((a) => {
                const m = people.members.find((x) => x.userId === a.userId)
                return (
                  <li key={a.userId}><span>{m?.label ?? 'Member'} <span className="muted small">{a.viaGroup ? `· ${setName(a.set)} through ${people.groups.find((g) => g.id === a.viaGroup)?.name ?? 'a group'}` : a.until ? `· until ${when(a.until)}` : ''}</span></span>
                    {a.viaGroup ? <span className="muted small">Set by the group</span> : m && m.role !== 'owner' ? <span className="entity-actions">
                    <SetPicker label={`What ${m.label} may do in ${c.name}`} sets={sets} value={a.set}
                               onChange={async (set) => { await teams.changeGrant(c.id, a.userId, set); toast(`${m.label}: ${setName(set)} in ${c.name}`); await after() }} />
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${m.label}'s access`} onClick={async () => {
                      try {
                        const r = await teams.revoke(c.id, a.userId)
                        toast(r.viaGroup ? `${m.label} still opens ${c.name} through ${people.groups.find((g) => g.id === r.viaGroup)?.name ?? 'a group'}` : `${m.label} can no longer open ${c.name}`)
                        await after()
                      }
                      catch (err) { toast(err instanceof Error ? err.message : 'Could not remove.', 'error') }
                    }}><IconX size={14} />Remove</button></span> : <span className="muted small">{setName(a.set)} · Owner</span>}</li>
                )
              })}
            </ul>
          )}
          {groupsWith.length ? (
            <>
              <h3 className="small-head">Through groups</h3>
              <ul className="entity-people">
                {groupsWith.map((g) => (
                  <li key={g.id}><span>{g.name} <span className="muted small">· {g.members.map(label).join(', ') || 'no members'}</span></span>
                    <span className="entity-actions">
                    <SetPicker label={`What ${g.name} may do in ${c.name}`} sets={sets} value={(() => { const x = g.collections.find((y) => y.collectionId === c.id)!; return x.set ?? legacySet(x.permission, x.hidePasswords) })()}
                               onChange={async (set) => { await teams.grantGroup(c.id, g.id, set); toast(`${g.name}: ${setName(set)} in ${c.name}`); await after() }} />
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Take ${c.name} away from ${g.name}`} onClick={async () => {
                      try { await teams.revokeGroup(c.id, g.id); toast(`${g.name} no longer opens ${c.name}`); await after() }
                      catch (err) { toast(err instanceof Error ? err.message : 'Could not change it.', 'error') }
                    }}><IconX size={14} />Remove</button></span></li>
                ))}
              </ul>
            </>
          ) : null}

          <form className="entity-add" onSubmit={async (e) => {
            e.preventDefault()
            try {
              if (who.startsWith('g:')) { const gid = who.slice(2); await teams.grantGroup(c.id, gid, setId); toast(`${people.groups.find((x) => x.id === gid)?.name ?? 'Group'} can open ${c.name}`) }
              else { const m = people.members.find((x) => x.userId === who)!; await teams.grant(c.id, m.userId, m.publicKey, setId); toast(`${m.label}: ${chosen?.name ?? setId} in ${c.name}`) }
              setWho(''); await after()
            } catch (err) { toast(err instanceof Error ? err.message : 'Could not share.', 'error') }
          }}>
            <div className="field"><label htmlFor="c-who">Give access to</label>
              <select id="c-who" aria-label="Member" value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">Choose a person or group…</option>
                <optgroup label="People">
                  {people.members.filter((m) => m.status === 'confirmed' && !(access ?? []).some((a) => a.userId === m.userId)).map((m) => <option key={m.userId} value={m.userId}>{m.label}</option>)}
                </optgroup>
                {people.groups.some((g) => !groupsWith.includes(g)) ? (
                  <optgroup label="Groups">
                    {people.groups.filter((g) => !groupsWith.includes(g)).map((g) => <option key={g.id} value={`g:${g.id}`}>{g.name}</option>)}
                  </optgroup>
                ) : null}
              </select></div>
            <div className="field"><label htmlFor="c-set">With</label>
              <select id="c-set" aria-label="Permission set" value={setId} onChange={(e) => setSetId(e.target.value)}>
                {sets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
            <button className="btn btn-primary" type="submit" disabled={!who}><IconPlus size={15} />Give access</button>
          </form>
          {chosen ? <p className="hint set-hint"><strong>{chosen.name}:</strong> {describeSet(chosen)}.</p> : null}
          <p className="hint">Seeing passwords, filling and backups are kept by the apps, not by encryption: anyone who can open a collection holds its key.</p>
        </section>
      ) : <p className="alert alert-info"><IconAlert size={16} />You can see this collection, but not manage who opens it. Someone who manages it can.</p>}

      {manage && (org.role === 'owner' || org.role === 'admin') ? (
        <DangerZone title="Delete this collection" action="Delete collection" typeName={c.name}
                    body={`Every item in ${c.name} is deleted, for everyone who could open it. This cannot be undone; take a backup under Recovery & backup first if you may need them.`}
                    onConfirm={async () => {
                      try { await teams.deleteCollection(c.id); toast(`${c.name} deleted`); go(null) }
                      catch (err) { toast(err instanceof Error ? err.message : 'Could not delete it.', 'error') }
                    }} />
      ) : null}
      <p className="muted small entity-foot">Key version {c.keyVersion}{c.until ? ` · your access ends ${when(c.until)}` : ''}</p>
    </>
  )
}

