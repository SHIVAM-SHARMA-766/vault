// The admin console (decisions/0031): everything an administrator does, kept
// apart from their own vault. A scope picker chooses what is being managed:
// the server (staff roles) or one organization (its owners and admins). Each
// scope has its own sections; members of an organization never come here.

import { LoadFailed } from '../../ui/kit.js'
import { useEffect, type ReactElement } from 'react'

import type { Edition, Features } from '../../lib/api.js'
import { useEdition, useInstance } from '../../lib/instance.js'
import { Link, type Route, href, navigate } from '../../lib/router.js'
import * as session from '../../lib/session.js'
import { refreshScopes, type Scope, useScopes } from '../../lib/workspace.js'
import { IconAlert, IconPulse, IconFolder, IconGrid, IconNote, IconShield, IconSliders, IconUser, IconUsers } from '../../ui/icons.js'
import { SectionChips } from '../../ui/SectionChips.js'
import { Shell } from '../../ui/Shell.js'
import { type ServerTab, ServerSection, serverTabs } from '../admin/Admin.js'
import { useTeams } from '../orgs/model.js'
import { TeamHealth } from './TeamHealth.js'
import { ReauthPrompt } from '../admin/Reauth.js'
import { InvitePerson } from './InvitePerson.js'
import { PermissionSets } from './PermissionSets.js'
import { OrgBackup, OrgMembers, OrgRecovery, PoliciesForm, useOrgPeople } from '../orgs/Orgs.js'
import { CollectionsSection, GroupsSection } from './OrgEntities.js'
import { OrgActivity } from './OrgActivity.js'

type ConsoleRoute = Extract<Route, { name: 'console' }>

const ORG_SECTIONS = [
  { id: 'members', label: 'People', Icon: IconUser, intro: 'Everyone in the organization: who belongs, who is invited, and who is waiting for you to confirm them.' },
  { id: 'groups', label: 'Groups', Icon: IconUsers, intro: 'Teams of members, to give collections to several people at once.' },
  { id: 'collections', label: 'Collections', Icon: IconFolder, intro: 'Shared folders, who can open each, and requests for access.' },
  { id: 'health', label: 'Password health', Icon: IconPulse, intro: 'Weak, reused, old and breached passwords in the collections you manage, worked out in this browser.' },
  { id: 'sets', label: 'Permission sets', Icon: IconShield, intro: 'What people may do in a collection: the built-in sets, and your own.' },
  { id: 'policies', label: 'Policies', Icon: IconSliders, intro: 'Rules every member must meet before the collections open for them.' },
  { id: 'activity', label: 'Activity', Icon: IconNote, intro: 'Who did what in this organization: sharing, people, policies, and the items members open. Opening, copying and filling are reported by members’ apps.' },
  { id: 'recovery', label: 'Recovery & backup', Icon: IconShield, intro: 'The recovery key that gives the organization back if every admin is locked out, and an encrypted backup.' },
] as const
type OrgSection = (typeof ORG_SECTIONS)[number]['id']

const scopeKey = (s: Scope) => (s.kind === 'server' ? 'server' : `org:${s.id}`)

export function Console({ state, route }: { state: session.Unlocked; route: ConsoleRoute }) {
  const { scopes: found, loaded, error } = useScopes(state)
  const { features, edition } = useEdition()
  // A business Vault is its company first; the server second (decisions/0032).
  const scopes = edition === 'business' ? [...found.filter((s) => s.kind === 'org'), ...found.filter((s) => s.kind === 'server')] : found
  const noCompany = edition === 'business' && !found.some((s) => s.kind === 'org') && state.role === 'owner'
  const instance = useInstance()

  const current: Scope | undefined = route.scope === 'server' ? scopes.find((s) => s.kind === 'server')
    : route.scope === 'org' ? scopes.find((s) => s.kind === 'org' && s.id === route.org)
    : undefined

  // No scope in the address, or one this account cannot manage: the first it can.
  useEffect(() => {
    // An organization that could not be looked up is not one they may not manage.
    if (!loaded || current || !scopes[0] || (error && route.scope === 'org')) return
    const first = scopes[0]
    navigate(href(first.kind === 'server' ? { name: 'console', scope: 'server', section: null } : { name: 'console', scope: 'org', org: first.id, section: null }), { replace: true })
  }, [loaded, current, scopes, error])

  if (!loaded) return <div className="boot">Loading…</div>
  if (error && !current && (!scopes.length || route.scope === 'org')) {
    return (
      <Shell state={state}>
        <main className="settings"><div className="settings-head"><h1>Admin console</h1></div>
          <LoadFailed error={`The organizations you manage could not be loaded. ${error}`} onRetry={refreshScopes} />
          <Link to="/app/" className="btn btn-secondary">Back to your vault</Link></main>
      </Shell>
    )
  }
  if (!scopes.length) {
    return (
      <Shell state={state}>
        <main className="settings"><div className="settings-head"><h1>Admin console</h1>
          <p className="alert alert-info"><IconAlert size={16} /><span>There is nothing for you to administer here. Organizations you join are under <Link to="/app/orgs" className="link">My organizations</Link>.</span></p></div>
          <Link to="/app/" className="btn btn-secondary">Back to your vault</Link></main>
      </Shell>
    )
  }
  if (!current) return <div className="boot">Loading…</div>

  const serverName = instance?.name && instance.name !== 'Vault' ? instance.name : 'This server'
  const choose = (key: string) => {
    const s = scopes.find((x) => scopeKey(x) === key)
    if (s) navigate(href(s.kind === 'server' ? { name: 'console', scope: 'server', section: null } : { name: 'console', scope: 'org', org: s.id, section: null }))
  }

  return (
    <Shell state={state}>
      <ReauthPrompt />
      <div className="admin-layout console-layout">
        <nav className="sidebar" aria-label="Admin console">
          <ScopePicker id="scope" scopes={scopes} current={current} serverName={serverName} onChoose={choose} />
          {current.kind === 'server'
            ? <ServerNav state={state} features={features} edition={edition} section={route.section} />
            : <OrgNav orgId={current.id} section={route.section} />}
          <div className="sidebar-foot">
            <IconShield size={14} /> {current.kind === 'server'
              ? 'You manage accounts here, not what is in them. Vault contents are encrypted before they reach the server, and nobody here can open them.'
              : 'You hold this organization’s keys in this browser only. Confirm people by fingerprint, never by email or chat.'}
          </div>
        </nav>
        {/* Below the width where the sidebar shows: the same picker, and the sections as chips. */}
        <div className="console-mobile">
          <ScopePicker id="scope-m" scopes={scopes} current={current} serverName={serverName} onChoose={choose} />
          {current.kind === 'server'
            ? <SectionChips className="console-chips" label="Sections" items={serverTabs(state, features, edition, instance?.companiesInvited === true)} active={serverTabs(state, features, edition, instance?.companiesInvited === true).find((t) => t.id === route.section)?.id ?? serverTabs(state, features, edition, instance?.companiesInvited === true)[0]?.id ?? 'overview'} onGo={(id) => navigate(href({ name: 'console', scope: 'server', section: id }))} />
            : <SectionChips className="console-chips" label="Sections" items={[...ORG_SECTIONS]} active={ORG_SECTIONS.find((t) => t.id === route.section)?.id ?? 'members'} onGo={(id) => navigate(href({ name: 'console', scope: 'org', org: current.id, section: id }))} />}
        </div>
        <main className="admin-main">
          {current.kind === 'server'
            ? <>
                {noCompany ? (
                  <div className="admin-section console-prompt">
                    <p className="alert alert-info"><IconAlert size={16} /><span><strong>Create your company</strong> to invite your people: they join it, you confirm them by fingerprint, and you share collections with them. <Link className="link" to="/app/orgs/new">Create the company</Link></span></p>
                  </div>
                ) : null}
                <ServerScope state={state} features={features} edition={edition} section={route.section} item={route.item ?? null} />
              </>
            : <OrgScope state={state} orgId={current.id} fallbackName={current.name} section={route.section} item={route.item ?? null} />}
        </main>
      </div>
    </Shell>
  )
}

function ScopePicker({ id, scopes, current, serverName, onChoose }: { id: string; scopes: Scope[]; current: Scope; serverName: string; onChoose: (key: string) => void }) {
  return (
    <div className="scope-picker">
      <label htmlFor={id} className="small muted">Managing</label>
      {scopes.length > 1 ? (
        <select id={id} value={scopeKey(current)} onChange={(e) => onChoose(e.target.value)}>
          {scopes.map((s) => <option key={scopeKey(s)} value={scopeKey(s)}>{s.kind === 'server' ? `${serverName} (server)` : s.name}</option>)}
        </select>
      ) : <p id={id} className="scope-name">{current.kind === 'server' ? serverName : current.name}</p>}
    </div>
  )
}

function NavList({ items, active, onGo }: { items: { id: string; label: string; group?: string; Icon: (p: { size?: number }) => ReactElement }[]; active: string; onGo: (id: string) => void }) {
  // Sections under quiet group headings (People, Activity, Configure) when they have one.
  return (
    <>
      {items.map(({ id, label, group, Icon }, i) => (
        <span key={id} className="side-entry">
          {group && group !== items[i - 1]?.group ? <span className="side-group" aria-hidden="true">{group}</span> : null}
          <button className={`side-item ${active === id ? 'side-active' : ''}`} onClick={() => onGo(id)} aria-current={active === id ? 'page' : undefined}>
            <Icon size={16} /><span>{label}</span>
          </button>
        </span>
      ))}
    </>
  )
}

function ServerNav({ state, features, edition, section }: { state: session.Unlocked; features: Features; edition: Edition; section: string | null }) {
  const tabs = serverTabs(state, features, edition, useInstance()?.companiesInvited === true)
  const active = tabs.find((t) => t.id === section)?.id ?? tabs[0]?.id ?? 'overview'
  const go = (id: string) => navigate(href({ name: 'console', scope: 'server', section: id }))
  return <NavList items={tabs} active={active} onGo={go} />
}

function ServerScope({ state, features, edition, section, item }: { state: session.Unlocked; features: Features; edition: Edition; section: string | null; item: string | null }) {
  const tabs = serverTabs(state, features, edition, useInstance()?.companiesInvited === true)
  const tab = (tabs.find((t) => t.id === section)?.id ?? tabs[0]?.id ?? 'overview') as ServerTab
  return <ServerSection state={state} tab={tab} item={item} onGo={(t, i = null) => navigate(href({ name: 'console', scope: 'server', section: t, item: i }))} />
}

function OrgNav({ orgId, section }: { orgId: string; section: string | null }) {
  const active = ORG_SECTIONS.find((t) => t.id === section)?.id ?? 'members'
  const go = (id: string) => navigate(href({ name: 'console', scope: 'org', org: orgId, section: id }))
  return <NavList items={[...ORG_SECTIONS]} active={active} onGo={go} />
}

/** What the page that adds one is called, per section. */
const NEW_LABEL: Partial<Record<OrgSection, string>> = { members: 'Invite someone', groups: 'New group', collections: 'New collection', sets: 'New permission set' }

function OrgScope({ state, orgId, fallbackName, section, item = null }: { state: session.Unlocked; orgId: string; fallbackName: string; section: string | null; item?: string | null }) {
  const teams = useTeams(state.vaultKey)
  const org = teams.orgs.find((o) => o.id === orgId)
  const people = useOrgPeople(org, teams)
  const tab: OrgSection = ORG_SECTIONS.find((t) => t.id === section)?.id ?? 'members'
  const info = ORG_SECTIONS.find((t) => t.id === tab)!
  // A group or collection has a page of its own under its section.
  // The crumb for a group or collection page: its name, or "New …".
  const itemLabel = !item ? null : item === 'new' ? NEW_LABEL[tab] ?? null
    : tab === 'sets' ? 'Edit'
    : tab === 'groups' ? people.groups.find((g) => g.id === item)?.name ?? null
    : tab === 'collections' ? teams.collections.find((c) => c.id === item)?.name ?? null : null
  // These say who and how many, so they wait until that is known.
  const needsPeople = tab === 'members' || tab === 'groups' || tab === 'collections' || tab === 'activity'
  const goItem = (next: string | null) => navigate(href({ name: 'console', scope: 'org', org: orgId, section: tab, item: next }))

  return (
    <div className="admin-section console-org">
      <div className="settings-head">
        <ol className="crumbs crumbs-admin" aria-label="Breadcrumb">
          <li><Link to="/app/console">Admin console</Link></li>
          <li><Link to={href({ name: 'console', scope: 'org', org: orgId, section: null })}>{org?.name ?? fallbackName}</Link></li>
          {itemLabel ? <>
            <li><button type="button" className="crumb-link" onClick={() => goItem(null)}>{info.label}</button></li>
            <li aria-current="page">{itemLabel}</li>
          </> : <li aria-current="page">{info.label}</li>}
        </ol>
        {/* A group, a collection and the page that makes one carry their own title. */}
        {itemLabel ? null : <><h1>{info.label}</h1><p className="muted">{info.intro}</p></>}
      </div>
      {teams.error ? <LoadFailed error={teams.error} onRetry={teams.load} /> : null}
      {people.error ? <LoadFailed error={`The people and groups here could not be loaded. ${people.error}`} onRetry={people.reload} /> : null}
      {!org ? (teams.error ? null : <div className="skeletons"><div className="skeleton" /></div>) : needsPeople && !people.loaded ? (people.error ? null : <div className="skeletons"><div className="skeleton" /></div>) : (
        <>
          {tab === 'members' ? (item === 'new'
            ? <InvitePerson org={org} people={people} go={goItem} />
            : <OrgMembers org={org} teams={teams} selfId={state.userId} people={people} onInvite={() => goItem('new')} />) : null}
          {tab === 'groups' ? <GroupsSection org={org} teams={teams} people={people} item={item} go={goItem} /> : null}
          {tab === 'collections' ? <CollectionsSection org={org} teams={teams} people={people} item={item} go={goItem} /> : null}
          {tab === 'health' ? <TeamHealth org={org} teams={teams} /> : null}
          {tab === 'sets' ? <PermissionSets org={org} item={item} go={goItem} /> : null}
          {tab === 'policies' ? <section className="settings-card org-card" aria-label={org.name}><PoliciesForm org={org} teams={teams} always /></section> : null}
          {tab === 'activity' ? <OrgActivity org={org} teams={teams} members={people.members} groups={people.groups} /> : null}
          {tab === 'recovery' ? (
            <section className="settings-card org-card" aria-label={org.name}>
              <div className="settings-card-head"><IconShield size={18} /><h2>Recovery key</h2></div>
              <OrgRecovery org={org} teams={teams} />
              <div className="settings-card-head console-sub"><IconGrid size={18} /><h2>Encrypted backup</h2></div>
              <p className="muted small">A file with every item in the collections you can open, each collection a folder, protected by a password you choose.</p>
              <OrgBackup org={org} teams={teams} />
            </section>
          ) : null}
        </>
      )}
    </div>
  )
}
