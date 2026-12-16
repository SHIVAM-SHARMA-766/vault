// One hosted company on a page of its own, run by the operator (admin console phase 4): its seats,
// suspend and resume, and the domains it verified. Vault contents and the
// company's own settings stay with the company.

import { useCallback, useEffect, useState } from 'react'

import { type AdminTenant, api } from '../../lib/api.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconGlobe, IconUser, IconUsers } from '../../ui/icons.js'
import { ConfirmButton, CopyButton, useToast } from '../../ui/kit.js'
import { type Crumb, DetailCard, ErrorBox, Section, run, when } from './common.js'

export function TenantPage({ id, parent, canWrite, onChanged }: { id: string; parent: Crumb; canWrite: boolean; onChanged: () => Promise<void> }) {
  const toast = useToast()
  const [t, setT] = useState<AdminTenant | null>(null)
  const [error, setError] = useState('')
  const [seats, setSeats] = useState('')
  const [domain, setDomain] = useState('')
  const load = useCallback(async () => {
    setError('')
    try {
      const d = await api.admin.tenant(await session.token(), id)
      setT(d); setSeats(d.seatLimit === null ? '' : String(d.seatLimit))
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load.') }
  }, [id])
  useEffect(() => { void load() }, [load])
  const act = async (fn: (tok: string) => Promise<unknown>, done: string) => {
    if (!(await run(toast, fn, done))) return false
    await load(); await onChanged()
    return true
  }

  return (
    <Section title={t?.hint || 'Company'} parent={parent} sub={t?.createdAt ? `Created ${when(t.createdAt)}` : null}>
      <div className="admin-detail">
        <ErrorBox error={error} onRetry={load} />
        {!t ? (error ? null : <div className="skeleton" />) : (
          <>
            <div className="pill-row">
              {t.suspended ? <span className="pill pill-danger">Suspended</span> : <span className="pill pill-ok">Active</span>}
              <span className="pill pill-plain">{t.seatLimit === null ? `${t.seatsUsed} seat${t.seatsUsed === 1 ? '' : 's'} used, no limit` : `${t.seatsUsed} of ${t.seatLimit} seats`}</span>
            </div>

            <div className="detail-grid">
            <DetailCard title="Seats" icon={<IconUser size={18} />} wide>
            <p className="muted small">Members and open invitations each take a seat. At the limit, the company can invite no one new until someone leaves or an invitation is withdrawn.</p>
            <form className="inline-form" onSubmit={(e) => {
              e.preventDefault()
              const n = seats.trim() === '' ? null : Number(seats)
              void act((tok) => api.admin.updateTenant(tok, id, { seatLimit: n }), n === null ? 'No seat limit' : `Seat limit set to ${n}`)
            }}>
              <input id="tenant-seats" type="number" min={1} max={100000} inputMode="numeric" placeholder="No limit" aria-label="Seat limit" disabled={!canWrite} value={seats} onChange={(e) => setSeats(e.target.value)} />
              <button className="btn btn-secondary btn-sm" type="submit" disabled={!canWrite || seats.trim() === (t.seatLimit === null ? '' : String(t.seatLimit))}>Save</button>
            </form>
            {t.seatLimit !== null && t.seatsUsed > t.seatLimit ? <p className="alert alert-warn"><IconAlert size={16} /><span>{t.seatsUsed} seats are in use, {t.seatsUsed - t.seatLimit} more than the limit. Nobody is removed; the company can invite no one until it is below {t.seatLimit}.</span></p> : null}
            </DetailCard>

            <DetailCard title="Domains" icon={<IconGlobe size={18} />} wide>
            <p className="muted small">A verified domain is this company&apos;s. People who sign up with an address at it get their vault without waiting for approval (not while the company is suspended), and are listed below to invite. Joining the company still needs an invitation and a fingerprint check.</p>
            {t.domains.length === 0 ? <p className="muted small">No domains yet.</p> : (
              <ul className="plain-list">
                {t.domains.map((d) => (
                  <li key={d.domain} className="domain-row">
                    <div><strong>{d.domain}</strong> {d.verifiedAt ? <span className="pill pill-ok">Verified</span> : <span className="pill pill-warn">Waiting for DNS</span>}</div>
                    {!d.verifiedAt ? (
                      <div className="dns-record">
                        <span className="muted small">Add this TXT record at the domain&apos;s DNS, then verify:</span>
                        <dl className="dns-fields">
                          <div><dt>Type</dt><dd><code>TXT</code></dd></div>
                          <div><dt>Name</dt><dd><code>{d.record.name}</code><CopyButton value={d.record.name} label="TXT name" /></dd></div>
                          <div><dt>Value</dt><dd><code>{d.record.value}</code><CopyButton value={d.record.value} label="TXT value" /></dd></div>
                        </dl>
                      </div>
                    ) : <span className="muted small">Verified {when(d.verifiedAt)}</span>}
                    {canWrite ? (
                      <div className="action-list">
                        {!d.verifiedAt ? <button className="btn btn-secondary btn-sm" onClick={() => void act((tok) => api.admin.verifyDomain(tok, id, d.domain), `${d.domain} is verified`)}>Verify</button> : null}
                        <ConfirmButton label="Remove" message={`Let ${d.domain} go? Sign-ups at it will need approval again.`} confirm={`Yes, remove ${d.domain}`}
                                       onConfirm={() => act((tok) => api.admin.releaseDomain(tok, id, d.domain), `${d.domain} released`)} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canWrite ? (
              <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void act((tok) => api.admin.claimDomain(tok, id, domain), 'Domain added: add its DNS record').then((ok) => { if (ok) setDomain('') }) }}>
                <input placeholder="acme.com" aria-label="Domain" value={domain} onChange={(e) => setDomain(e.target.value)} />
                <button className="btn btn-secondary btn-sm" type="submit" disabled={!domain.trim()}>Add domain</button>
              </form>
            ) : null}
            </DetailCard>

            {t.atDomains.length ? <DetailCard title="At its domains, not in it yet" icon={<IconUsers size={18} />} wide>
              <ul className="plain-list">{t.atDomains.map((a) => <li key={a.userId}>{a.email}</li>)}</ul>
              {t.atDomainsTotal > t.atDomains.length ? <p className="muted small">And {t.atDomainsTotal - t.atDomains.length} more.</p> : null}
              <p className="muted small">The company&apos;s admins invite them from People.</p>
            </DetailCard> : null}

            {canWrite ? <DetailCard title="Danger zone" icon={<IconAlert size={18} />} wide danger>
              <div className="action-list">
                {t.suspended
                  ? <button className="btn btn-sm btn-secondary" onClick={() => void act((tok) => api.admin.updateTenant(tok, id, { suspended: false }), 'Company resumed')}>Resume company</button>
                  : <ConfirmButton className="btn btn-sm btn-danger" label="Suspend company" confirm="Yes, suspend"
                                   message={`Suspend ${t.hint || 'this company'}? Its members keep their own vaults but cannot open the company's collections, and it takes no one new, until you resume it. The other owners and admins are told.`}
                                   onConfirm={() => act((tok) => api.admin.updateTenant(tok, id, { suspended: true }), 'Company suspended')} />}
              </div>
            </DetailCard> : null}
            </div>
          </>
        )}
      </div>
    </Section>
  )
}
