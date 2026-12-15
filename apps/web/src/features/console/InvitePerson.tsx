// Inviting someone to an organization, on a page of its own: who, as what, until
// when, and the groups they join once confirmed. Where the server sends someone
// without an account a sign-up code (decisions/0032), the code is shown here
// once, before going back to the list.

import { useState } from 'react'

import { api } from '../../lib/api.js'
import { when } from '../../lib/format.js'
import { useEdition } from '../../lib/instance.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconPlus } from '../../ui/icons.js'
import { CopyButton, useToast } from '../../ui/kit.js'
import type { OrgView } from '../orgs/model.js'
import type { OrgPeople } from '../orgs/Orgs.js'
import { BackLink, type Go } from './OrgEntities.js'

const dateIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

export function InvitePerson({ org, people, go }: { org: OrgView; people: OrgPeople; go: Go }) {
  const toast = useToast()
  const { edition } = useEdition()
  const [email, setEmail] = useState('')
  const [label, setLabel] = useState('')
  const [role, setRole] = useState<'member' | 'guest'>('member')
  const [until, setUntil] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [signup, setSignup] = useState<{ label: string; code: string; emailed: boolean; expiresAt: string; warning?: string } | null>(null)

  async function invite(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const ends = role === 'guest' && until ? new Date(`${until}T23:59:59`).toISOString() : undefined
      const res = await api.orgs.invite(await session.token(), org.id, email.trim(), label.trim(), role, chosen, edition === 'business', ends)
      const who = label.trim() || email.trim().split('@')[0]!
      await people.reload()
      if (res.signup) { setSignup({ label: who, ...res.signup, ...(res.warning ? { warning: res.warning } : {}) }); setBusy(false); return }
      toast(`${who} is invited. They will see it when they sign in.`)
      go(null)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not invite.', 'error')
      setBusy(false)
    }
  }

  return (
    <>
      <BackLink label="All people" go={go} />
      <header className="entity-title"><h1 id="invite-title">Invite someone</h1></header>
      {signup ? (
        <section className="issued signup-code" role="status" aria-labelledby="invite-title">
          <p><strong>{signup.label} has no account yet.</strong> {signup.emailed ? 'They were emailed a sign-up link.' : 'Send them this sign-up code, by a channel you trust:'} It works once, until {when(signup.expiresAt)}; then they accept the invitation and you confirm them under People.</p>
          {signup.emailed ? null : <div className="recovery-key"><code>{signup.code}</code><CopyButton value={signup.code} label="Sign-up code" /></div>}
          {signup.warning ? <p className="alert alert-warn"><IconAlert size={16} />{signup.warning}</p> : null}
          <div className="confirm-actions"><button type="button" className="btn btn-primary btn-sm" onClick={() => go(null)}>Done</button></div>
        </section>
      ) : (
        <form className="settings-card entity-form" aria-labelledby="invite-title" onSubmit={invite}>
          <div className="field">
            <label htmlFor="oi-email">Email</label>
            <input id="oi-email" type="email" required autoFocus placeholder="name@example.com" aria-label="Email to invite" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="oi-label">Name <span className="muted">(for you, optional)</span></label>
            <input id="oi-label" placeholder="e.g. Ravi" aria-label="Name for this member" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="oi-role">Invite as</label>
            <select id="oi-role" aria-label="Invite as" value={role} onChange={(e) => setRole(e.target.value as 'member' | 'guest')}>
              <option value="member">Member</option>
              <option value="guest">Guest</option>
            </select>
            <p className="hint">{role === 'guest'
              ? 'A guest sees only the collections you give them, not the other members or groups, and cannot ask for more.'
              : 'A member sees the other people here, and the collections given to them or their groups.'}</p>
          </div>
          {role === 'guest' ? (
            <div className="field">
              <label htmlFor="guest-until">Guest until <span className="muted">(optional)</span></label>
              <input id="guest-until" type="date" value={until} min={dateIn(1)} max={dateIn(365)} onChange={(e) => setUntil(e.target.value)} />
              <p className="hint">Their access ends on this date.</p>
            </div>
          ) : null}
          {people.groups.length ? (
            <div className="invite-groups" role="group" aria-label="Add to groups once confirmed">
              <span className="small muted">Add to groups once confirmed:</span>
              {people.groups.map((g) => (
                <label key={g.id} className="check"><input type="checkbox" checked={chosen.includes(g.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, g.id] : chosen.filter((x) => x !== g.id))} /><span>{g.name}</span></label>
              ))}
            </div>
          ) : null}
          <p className="hint invite-next">{edition === 'business'
            ? 'Someone without an account gets a sign-up code. They accept under My organizations, then you confirm them by fingerprint.'
            : 'They need an account on this server. They accept under My organizations, then you confirm them by fingerprint.'}</p>
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" onClick={() => go(null)}>Cancel</button>
            <button className="btn btn-primary" type="submit" disabled={busy || !email.trim()}>{busy ? <span className="spinner" /> : <IconPlus size={16} />}Invite</button>
          </div>
        </form>
      )}
    </>
  )
}
