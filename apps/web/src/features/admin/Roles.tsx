// The roles page (product review R1): who can do what in the admin console.
// What each role may do comes from the server's own permission table
// (services/api/src/roles.ts), so this page cannot drift from what the server
// enforces; this file only words it.

import { type ReactNode } from 'react'

import { type Permission, type Role, api } from '../../lib/api.js'
import { IconCheck, IconGlobe, IconInbox, IconKey, IconNote, IconShield, IconSliders, IconUser } from '../../ui/icons.js'
import { ErrorBox, ROLE_HELP, ROLE_LABELS, Section, useAdminData } from './common.js'
import { presetUsersFilter } from './Users.js'

const loadRoles = (t: string) => api.admin.roles(t)

/** The permissions, grouped by what they are about, in plain words. */
const AREAS: { area: string; icon: ReactNode; items: { permission: Permission; label: string }[] }[] = [
  { area: 'Accounts', icon: <IconUser size={15} />, items: [
    { permission: 'overview.read', label: 'See the overview' },
    { permission: 'users.read', label: 'See accounts and organizations' },
    { permission: 'users.write', label: 'Disable, sign out, offboard and reset two-factor' },
    { permission: 'roles.write', label: 'Give and take away staff roles' },
  ] },
  { area: 'Invitations', icon: <IconKey size={15} />, items: [
    { permission: 'invites.read', label: 'See invitations and vault requests' },
    { permission: 'invites.write', label: 'Invite people, approve vault requests' },
  ] },
  { area: 'Service desk', icon: <IconInbox size={15} />, items: [
    { permission: 'desk.read', label: 'Read tickets' },
    { permission: 'desk.write', label: 'Answer, assign and close tickets' },
  ] },
  { area: 'Website', icon: <IconGlobe size={15} />, items: [
    { permission: 'site.read', label: 'See the website editor' },
    { permission: 'site.write', label: 'Edit text, images and the banner' },
    { permission: 'site.publish', label: 'Publish changes' },
  ] },
  { area: 'Server', icon: <IconSliders size={15} />, items: [
    { permission: 'settings.write', label: 'Change registration, policies and system settings' },
    { permission: 'audit.read', label: 'Read the audit log and reports' },
  ] },
]

const STAFF: Role[] = ['owner', 'admin', 'support', 'marketing', 'viewer']

export function Roles({ onGo }: { onGo: () => void }) {
  const { data, error, reload } = useAdminData(loadRoles)
  const seePeople = (role: Role) => { presetUsersFilter({ role }); onGo() }
  const has = (role: Role, p: Permission) => data?.roles.find((r) => r.role === role)?.permissions.includes(p) ?? false
  return (
    <Section title="Roles" sub="Who can do what in this admin console. Owners are set in the host configuration; an owner gives the other roles to people from Users. Nobody, whatever their role, can open another person's vault.">
      <ErrorBox error={error} onRetry={() => reload()} />
      {!data ? (error ? null : <div className="skeletons">{[0, 1].map((i) => <div key={i} className="skeleton" />)}</div>) : <>
        <div className="role-grid">
          {data.roles.map((r) => (
            <article key={r.role} className={`admin-card role-card role-${r.role}`} aria-labelledby={`role-${r.role}`}>
              <div className="role-card-head">
                <span className="role-icon" aria-hidden="true">{r.role === 'user' ? <IconUser size={16} /> : <IconShield size={16} />}</span>
                <h2 id={`role-${r.role}`}>{ROLE_LABELS[r.role]}</h2>
                <span className="pill">{r.count} {r.count === 1 ? 'person' : 'people'}</span>
              </div>
              <p className="muted small">{ROLE_HELP[r.role]}</p>
              <p className="role-meta small">
                {r.role === 'owner' ? 'Set on the host, in ADMIN_EMAILS.' : r.role === 'user' ? 'Everyone without a staff role.' : `${r.permissions.length} of ${data.permissions.length} permissions.`}
              </p>
              {r.count ? <button type="button" className="link" onClick={() => seePeople(r.role)}>See {r.count === 1 ? 'who' : `all ${r.count}`}</button> : null}
            </article>
          ))}
        </div>

        <section className="admin-card role-matrix" aria-labelledby="matrix-title">
          <div className="admin-card-head"><IconNote size={16} /><h2 id="matrix-title">What each role may do</h2></div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th scope="col">Permission</th>{STAFF.map((role) => <th key={role} scope="col" className="num">{ROLE_LABELS[role]}</th>)}</tr>
              </thead>
              {AREAS.map((a) => (
                <tbody key={a.area}>
                  <tr className="matrix-area"><th colSpan={STAFF.length + 1} scope="rowgroup"><span aria-hidden="true">{a.icon}</span>{a.area}</th></tr>
                  {a.items.map((it) => (
                    <tr key={it.permission}>
                      <th scope="row" className="matrix-label">{it.label}</th>
                      {STAFF.map((role) => (
                        <td key={role} className="num">
                          {has(role, it.permission)
                            ? <span className="matrix-yes" aria-label={`${ROLE_LABELS[role]}: yes`}><IconCheck size={15} /></span>
                            : <span className="matrix-no" aria-label={`${ROLE_LABELS[role]}: no`}>—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          <p className="muted small matrix-foot">A plain <strong>User</strong> has none of these. Admins cannot change roles, and nobody can manage someone of their own rank or above.</p>
        </section>
      </>}
    </Section>
  )
}
