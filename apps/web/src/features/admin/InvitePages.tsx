// Inviting people to the server, each way on a page of its own: one person,
// many from a pasted list, or a company on a hosted server (decisions/0033).

import { useState } from 'react'

import { type Role, api } from '../../lib/api.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconPlus } from '../../ui/icons.js'
import { CopyButton, useToast } from '../../ui/kit.js'
import { type Crumb, ROLE_LABELS, Section } from './common.js'

/** One person: a single-use code, which the list shows once on return. */
export function NewInvitation({ parent, canRoles, onIssued, onClose }: {
  parent: Crumb; canRoles: boolean; onClose: () => void
  onIssued: (x: { code: string; label: string; expiresAt: string; emailedTo?: string }) => void
}) {
  const toast = useToast()
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [days, setDays] = useState(7)
  const [role, setRole] = useState<Role>('user')
  const [busy, setBusy] = useState(false)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const to = email.trim()
      const res = await api.admin.createInvite(await session.token(), label.trim(), days, role, to)
      if (res.warning) toast(res.warning, 'error')
      if (to && !res.emailed) toast('The invitation was created, but the email could not be sent. Copy the code instead.', 'error')
      onIssued({ code: res.code, label: res.invite.label, expiresAt: res.invite.expiresAt, ...(res.emailed ? { emailedTo: to } : {}) })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the invitation.', 'error')
      setBusy(false)
    }
  }

  return (
    <Section title="Invite someone" parent={parent} sub="A single-use code to create an account here, emailed with a link if you give an address.">
      <form className="settings-card entity-form" onSubmit={create} aria-label="Invite someone">
        <div className="field">
          <label htmlFor="inv-label">Who is it for?</label>
          <input id="inv-label" required autoFocus maxLength={80} placeholder="e.g. Rahul — personal laptop" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="inv-email">Email it to <span className="muted">(optional)</span></label>
          <input id="inv-email" type="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className={canRoles ? 'grid-2' : undefined}>
          <div className="field">
            <label htmlFor="inv-days">Expires after</label>
            <select id="inv-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}
            </select>
          </div>
          {canRoles ? (
            <div className="field">
              <label htmlFor="inv-role">Starts as</label>
              <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {(['user', 'viewer', 'support', 'marketing', 'admin'] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            </div>
          ) : null}
        </div>
        <div className="settings-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" type="submit" disabled={busy || !label.trim()}>{busy ? <span className="spinner" /> : <IconPlus size={16} />}Create invitation</button>
        </div>
      </form>
    </Section>
  )
}

/** A company on a hosted server: whoever signs up with the code creates it. */
export function InviteCompany({ parent, onIssued, onClose }: {
  parent: Crumb; onClose: () => void; onIssued: (x: { code: string; label: string; expiresAt: string; emailed: boolean }) => void
}) {
  const toast = useToast()
  const [company, setCompany] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const res = await api.admin.companyInvite(await session.token(), company.trim(), email.trim())
      if (res.warning) toast(res.warning, 'error')
      if (email.trim() && !res.emailed) toast('The invitation was created, but the email could not be sent. Copy the code instead.', 'error')
      onIssued({ code: res.code, label: res.invite.label, expiresAt: res.invite.expiresAt, emailed: res.emailed })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the invitation.', 'error')
      setBusy(false)
    }
  }
  return (
    <Section title="Invite a company" parent={parent} sub="The person who signs up with the code may create one company, and runs it from their own Admin console: its people, collections and policies.">
      <form className="settings-card entity-form" onSubmit={create} aria-label="Invite a company">
        <div className="field">
          <label htmlFor="co-name">Company</label>
          <input id="co-name" required autoFocus maxLength={80} placeholder="e.g. Acme Corp" aria-label="Company name" value={company} onChange={(e) => setCompany(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="co-email">Their email <span className="muted">(optional)</span></label>
          <input id="co-email" type="email" placeholder="name@example.com" aria-label="Their email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="settings-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" type="submit" disabled={busy || !company.trim()}>{busy ? <span className="spinner" /> : <IconPlus size={16} />}Create invitation</button>
        </div>
      </form>
    </Section>
  )
}

/** "email, name" per line — what a spreadsheet column pastes as. */
export function parsePeople(text: string): { people: { email: string; name?: string }[]; problems: string[] } {
  const people: { email: string; name?: string }[] = []
  const problems: string[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || /^email\b/i.test(line)) return
    const [email = '', ...rest] = line.split(/[,;\t]/).map((x) => x.trim())
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { problems.push(`Line ${i + 1}: "${email}" is not an email address`); return }
    const name = rest.join(' ').trim()
    people.push({ email, ...(name ? { name } : {}) })
  })
  return { people, problems }
}

/** Many people at once, from a pasted list. The codes stay on this page, as
 *  each is shown once. */
export function InviteMany({ parent, canRoles, onDone, onClose }: { parent: Crumb; canRoles: boolean; onDone: () => Promise<void>; onClose: () => void }) {
  const toast = useToast()
  const [text, setText] = useState('')
  const [days, setDays] = useState(7)
  const [role, setRole] = useState<Role>('user')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Awaited<ReturnType<typeof api.admin.bulkInvite>> | null>(null)
  const parsed = parsePeople(text)

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const res = await api.admin.bulkInvite(await session.token(), parsed.people, days, role)
      setDone(res); setText('')
      await onDone()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send the invitations.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Invite many people" parent={parent} sub="Everyone gets a code of their own, emailed with a link where this server sends mail.">
    <form className="settings-card entity-form bulk-invite" onSubmit={send} aria-label="Invite many people">
      <div className="field">
        <label htmlFor="bulk-people">One person per line: email, then a name you will recognize (optional)</label>
        <textarea id="bulk-people" rows={8} autoFocus spellCheck={false} placeholder={'asha@example.com, Asha (finance)\nravi@example.com, Ravi'} value={text} onChange={(e) => setText(e.target.value)} />
        <p className="hint">{parsed.people.length} {parsed.people.length === 1 ? 'person' : 'people'}{parsed.problems.length ? ` · ${parsed.problems.length} line${parsed.problems.length === 1 ? '' : 's'} to fix` : ''}. Pasting a column from a spreadsheet works.</p>
        {parsed.problems.slice(0, 5).map((p) => <p key={p} className="hint hint-error">{p}</p>)}
      </div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="bulk-days">Expires after</label>
          <select id="bulk-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}
          </select>
        </div>
        {canRoles ? (
          <div className="field">
            <label htmlFor="bulk-role">Everyone starts as</label>
            <select id="bulk-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {(['user', 'viewer', 'support', 'marketing', 'admin'] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
          </div>
        ) : null}
      </div>
      {done ? (
        <div className="issued">
          {done.warning ? <p className="alert alert-warn"><IconAlert size={16} /><span>{done.warning}</span></p> : null}
          <p><strong>{done.results.filter((r) => r.emailed).length} of {done.results.length} emailed.</strong> {done.results.some((r) => r.code) ? 'Send the others their code yourself — each is shown once:' : ''}</p>
          {done.results.some((r) => r.skipped) ? <p className="small">Not invited, as they have an account here already: {done.results.filter((r) => r.skipped).map((r) => r.email).join(', ')}.</p> : null}
          {done.results.some((r) => r.code) ? (
            <>
              <ul className="bulk-codes">{done.results.filter((r) => r.code).map((r) => <li key={r.email}><span>{r.email}</span> <code>{r.code}</code></li>)}</ul>
              <CopyButton value={done.results.filter((r) => r.code).map((r) => `${r.email},${r.code}`).join('\n')} label="Codes" />
            </>
          ) : null}
        </div>
      ) : null}
      <div className="settings-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>{done ? 'Done' : 'Cancel'}</button>
        <button className="btn btn-primary" type="submit" disabled={busy || !parsed.people.length || parsed.problems.length > 0}>
          {busy ? <><span className="spinner" />Sending…</> : `Invite ${parsed.people.length || ''}`.trim()}
        </button>
      </div>
    </form>
    </Section>
  )
}
