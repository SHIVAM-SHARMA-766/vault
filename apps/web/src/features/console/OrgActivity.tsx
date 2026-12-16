// An organization's activity, as its admins read it: who did what, to which
// item, person or collection. The server keeps the last 500 events with ids
// only; names are decrypted here, so searching, filtering and the CSV export
// all happen in this browser and nothing readable goes back to the server.

import { useEffect, useMemo, useState } from 'react'

import { api } from '../../lib/api.js'
import { download } from '../../lib/download.js'
import * as session from '../../lib/session.js'
import { IconDownload, IconNote, IconRefresh, IconSearch } from '../../ui/icons.js'
import { useToast } from '../../ui/kit.js'
import { EmptyState, when } from '../admin/common.js'
import type { GroupView } from '../orgs/Orgs.js'
import type { OrgMember } from '../../lib/api.js'
import type { OrgView, Teams } from '../orgs/model.js'

/** Every action an organization records, in words. A test checks that each
 *  action the server writes has one, so no raw id ever reaches this page. */
export const ORG_ACTIONS: Record<string, string> = {
  'item.view': 'Opened an item',
  'item.reveal': 'Revealed a secret',
  'item.copy': 'Copied from an item',
  'item.fill': 'Filled a page',
  'item.create': 'Added an item',
  'item.edit': 'Edited an item',
  'item.delete': 'Deleted an item',
  'item.sensitive': 'Marked an item sensitive',
  'item.not-sensitive': 'Cleared the sensitive mark',
  'access.grant': 'Gave access',
  'access.grant-group': 'Gave a group access',
  'access.change': 'Changed access',
  'access.change-group': 'Changed what a group may do',
  'access.revoke-group': 'Took a collection from a group',
  'access.revoke': 'Removed access',
  'access.expire': 'Temporary access ended',
  'access.request': 'Asked for access',
  'access.deny': 'Turned down a request',
  'collection.create': 'Created a collection',
  'collection.rename': 'Renamed a collection',
  'collection.delete': 'Deleted a collection',
  'collection.rotate': 'Rotated a collection key',
  'member.invite': 'Invited someone',
  'member.withdraw': 'Withdrew an invitation',
  'member.make-admin': 'Made someone an admin',
  'member.make-member': 'Made someone a member',
  'member.confirm': 'Confirmed a member',
  'member.reconfirm': 'Confirmed a member again',
  'member.remove': 'Removed a member',
  'member.leave': 'Left the organization',
  'group.create': 'Created a group',
  'group.delete': 'Deleted a group',
  'group.add': 'Added someone to a group',
  'group.remove': 'Took someone out of a group',
  'policies.change': 'Changed the policies',
  'recovery.set': 'Set up the recovery key',
  'recovery.refused': 'Used a wrong recovery key',
  'org.recover': 'Recovered access with the recovery key',
}

const KINDS: [string, string][] = [['item', 'Items'], ['access', 'Access'], ['collection', 'Collections'], ['member', 'People'], ['group', 'Groups'], ['org', 'Organization']]
const kindOf = (action: string) => { const k = action.split('.')[0]!; return KINDS.some(([id]) => id === k) ? k : 'org' }
const PAGE = 50
const LIMIT = 500

type Event = Awaited<ReturnType<typeof api.orgs.events>>['events'][number]
interface Row { at: string; actor: string; who: string; action: string; what: string; detail: string; collection: string; reported: boolean }

/** A cell for a spreadsheet: quoted, and never read as a formula. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`

export function OrgActivity({ org, teams, members, groups }: { org: OrgView; teams: Teams; members: OrgMember[]; groups: GroupView[] }) {
  const toast = useToast()
  const [events, setEvents] = useState<Event[] | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [person, setPerson] = useState('')
  const [kind, setKind] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(0)
  const load = async () => {
    setError('')
    try { setEvents((await api.orgs.events(await session.token(), org.id)).events) }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load the activity.') }
  }
  useEffect(() => { void load() }, [org.id])

  // Names, decrypted in this browser. Someone no longer in the organization
  // shows as a former member; the server's own jobs (an access that ran out)
  // as Vault.
  const rows = useMemo<Row[]>(() => {
    const person = (u: string | null) => !u ? '' : u === 'system' ? 'Vault (automatic)' : members.find((m) => m.userId === u)?.label ?? 'A former member'
    const item = (id: string | null) => !id ? '' : teams.shared.find((e) => e.id === id)?.name ?? 'An item no longer here'
    const coll = (id: string | null) => !id ? '' : teams.collections.find((c) => c.id === id)?.name ?? 'A deleted collection'
    return (events ?? []).map((e) => {
      const detail = e.action.startsWith('item.') ? item(e.itemId)
        : /^access\..*-group$/.test(e.action) || e.action === 'group.create' || e.action === 'group.delete' ? groups.find((g) => g.id === e.target)?.name ?? 'A deleted group'
        : e.action === 'org.recover' || e.action === 'member.invite' || e.action === 'member.withdraw' ? e.target || 'Someone'
        : e.action.startsWith('group.') ? `${person(e.target)} · ${groups.find((g) => g.id === e.groupId)?.name ?? 'A deleted group'}`
        : e.action.startsWith('access.') || e.action.startsWith('member.') ? person(e.target) : ''
      return { at: e.at, actor: e.actor, who: person(e.actor), action: e.action, what: ORG_ACTIONS[e.action] ?? e.action, detail, collection: coll(e.collectionId), reported: e.reported }
    })
  }, [events, members, groups, teams.shared, teams.collections])

  const people = useMemo(() => [...new Map(rows.map((r) => [r.actor, r.who])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows])
  const shown = useMemo(() => {
    const q = text.trim().toLowerCase()
    return rows.filter((r) => (!person || r.actor === person) && (!kind || kindOf(r.action) === kind)
      && (!from || r.at.slice(0, 10) >= from) && (!to || r.at.slice(0, 10) <= to)
      && (!q || [r.who, r.what, r.detail, r.collection].some((v) => v.toLowerCase().includes(q))))
  }, [rows, text, person, kind, from, to])
  useEffect(() => setPage(0), [text, person, kind, from, to])

  const filtered = !!(text.trim() || person || kind || from || to)
  const slice = shown.slice(page * PAGE, page * PAGE + PAGE)
  const exportCsv = () => {
    const head = ['When', 'Who', 'Action', 'Detail', 'Collection', 'Reported by app']
    const body = shown.map((r) => [r.at, r.who, r.what, r.detail, r.collection, r.reported ? 'yes' : 'no'])
    const slug = org.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'organization'
    download(`vault-activity-${slug}-${new Date().toISOString().slice(0, 10)}.csv`, [head, ...body].map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n', 'text/csv')
    toast(`Exported ${shown.length} event${shown.length === 1 ? '' : 's'}`)
  }

  return (
    <section className="settings-card org-card org-activity" aria-label={org.name}>
      <div className="settings-card-head activity-head">
        <IconNote size={18} /><h2>{!events ? 'Activity' : `${filtered ? `${shown.length} of ` : ''}${rows.length} event${rows.length === 1 ? '' : 's'}`}</h2>
        <span className="head-actions">
          <button className="btn btn-secondary btn-sm" disabled={!shown.length} onClick={exportCsv}><IconDownload size={15} />Export CSV</button>
          <button className="btn btn-secondary btn-sm" onClick={() => void load()}><IconRefresh size={15} />Refresh</button>
        </span>
      </div>
      <div className="table-toolbar">
        <label className="search-field">
          <IconSearch size={15} />
          <input type="search" placeholder="Search by person, item or collection" aria-label="Search the activity" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Everyone</option>
          {people.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Kind of action" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Every action</option>
          {KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label className="date-field">From <input type="date" aria-label="From" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="date-field">To <input type="date" aria-label="To" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        {filtered ? <button className="link" onClick={() => { setText(''); setPerson(''); setKind(''); setFrom(''); setTo('') }}>Clear filters</button> : null}
      </div>
      {error ? <p className="alert alert-error">{error}</p> : null}
      {!events ? (error ? null : <div className="skeletons">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</div>)
        : shown.length === 0 ? <EmptyState icon={<IconNote size={26} />} title={filtered ? 'Nothing matches' : 'No activity yet'}>{filtered ? 'Try another search, person, action or date range.' : 'Inviting people, sharing collections and opening items will show here.'}</EmptyState> : (
          <div className="table-wrap">
            <table className="data stack">
              <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th><th>Collection</th></tr></thead>
              <tbody>
                {slice.map((r, i) => (
                  <tr key={`${r.at}-${i}`}>
                    <td data-label="When">{when(r.at)}</td>
                    <td data-label="Who">{r.who}</td>
                    <td data-label="Action" className="strong"><span>{r.what}{r.reported ? <span className="muted small" title="Opening, revealing, copying and filling are reported by the member's app"> · by app</span> : null}</span></td>
                    <td data-label="Detail">{r.detail || '—'}</td>
                    <td data-label="Collection">{r.collection || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {shown.length > PAGE ? (
        <div className="pager">
          <span className="muted small">{page * PAGE + 1}–{page * PAGE + slice.length} of {shown.length}</span>
          <button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <button className="btn btn-secondary btn-sm" disabled={(page + 1) * PAGE >= shown.length} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      ) : null}
      {events && events.length >= LIMIT ? <p className="muted small">Showing the latest {LIMIT} events. Export regularly if you need a longer record.</p> : null}
    </section>
  )
}
