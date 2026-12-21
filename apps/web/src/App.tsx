// The top of the client: the sign-in screens while locked, and the routed
// screens once unlocked. Routing lives in lib/router.tsx; every screen draws
// its own content inside ui/Shell.tsx.

import { usePageTitle, useEdition } from './lib/instance.js'
import { Suspense, lazy, useEffect, useState } from 'react'

import { api } from './lib/api.js'
import { newIdentity, newSigningKey } from './lib/identity.js'
import { BrandMark, SupportContact, useInstance } from './lib/instance.js'
import { useRoute } from './lib/router.js'
import { ssoErrorMessage, takeSsoReturn } from './lib/sso.js'
import * as prefs from './lib/prefs.js'
import * as session from './lib/session.js'
import { IconArrowLeft, IconLock } from './ui/icons.js'
import { ToastProvider } from './ui/kit.js'
import { Recover } from './features/auth/Recover.js'
import { Register } from './features/auth/Register.js'
import { Unlock } from './features/auth/Unlock.js'
import { ResetAccountPassword } from './features/auth/AccountSteps.js'
import { ExtensionKey } from './features/auth/ExtensionKey.js'
import { PublicRequest } from './features/desk/PublicRequest.js'
import { Vault } from './features/vault/Vault.js'
import { t, useLocale } from './lib/i18n.js'
import { forgetIdentity } from './features/orgs/model.js'

// Screens most visits never open load on demand, so unlocking the vault does
// not wait for the admin panel, the website editor or import parsers.
const Console = lazy(() => import('./features/console/Console.js').then((m) => ({ default: m.Console })))
const Settings = lazy(() => import('./features/settings/Settings.js').then((m) => ({ default: m.Settings })))
const Transfer = lazy(() => import('./features/transfer/Transfer.js').then((m) => ({ default: m.Transfer })))
const Support = lazy(() => import('./features/desk/Support.js').then((m) => ({ default: m.Support })))
const Orgs = lazy(() => import('./features/orgs/Orgs.js').then((m) => ({ default: m.Orgs })))
const ShareView = lazy(() => import('./features/share/ShareView.js').then((m) => ({ default: m.ShareView })))
const Loading = () => <div className="boot">Loading…</div>

type AuthView = 'unlock' | 'register' | 'recover' | 'request-access' | 'signin-help' | 'account-reset'

export function App() {
  const [unlocked, setUnlocked] = useState(session.get())
  useEffect(() => session.subscribe((s) => { if (!s) prefs.reset(); setUnlocked(s) }), [])

  // A language change re-renders everything in the new language; the vault
  // stays unlocked (its keys live outside the component tree).
  const locale = useLocale()
  return (
    <ToastProvider key={locale}>
      {/* A share link opens the same way signed in or not, and never touches the vault. */}
      {location.pathname.startsWith('/app/s/') ? <Suspense fallback={<Loading />}><ShareView /></Suspense>
        // The browser extension asks for a security key here; signed in or not makes no difference.
        : location.pathname === '/app/extension-key' ? <ExtensionKey />
        : unlocked ? <Signed state={unlocked} /> : <AuthScreen />}
    </ToastProvider>
  )
}

/** Once per unlock: learn the account's id and role, and enrol an identity
 *  key on accounts from before identity keys existed (decisions/0009). */
let loadedFor: Uint8Array | null = null

function useAccount(state: session.Unlocked) {
  // The vault key is a new object on every unlock, so this runs once per unlock.
  useEffect(() => {
    // Once per unlock, not per mount: a language change remounts the tree,
    // and loading again then could undo the change being saved.
    if (loadedFor !== state.vaultKey) { loadedFor = state.vaultKey; void prefs.load(state.vaultKey) }
    void (async () => {
      try {
        const me = await api.me(await session.token())
        session.patch({ userId: me.userId, isAdmin: me.isAdmin, role: me.role, canCreateCompany: me.canCreateCompany !== false, permissions: me.permissions, policyGap: me.policyGap, shareLinks: { allowed: me.policy.shareLinks, maxDays: me.policy.shareLinkMaxDays } })
        session.setServerIdleLimit(me.policy.maxIdleMinutes)
        if (!me.identity) {
          try {
            await api.setIdentity(await session.token(), await newIdentity(state.vaultKey))
          } catch { /* tried again on the next unlock */ }
        }
        // A signing key for signed key grants (decisions/0025), once.
        if (!me.identity?.signingPublicKey) {
          try {
            await api.setSigningKey(await session.token(), await newSigningKey(state.vaultKey))
            forgetIdentity()
          } catch { /* tried again on the next unlock */ }
        }
      } catch { /* the vault still works; staff screens just stay hidden */ }
    })()
  }, [state.vaultKey])
}

function Signed({ state }: { state: session.Unlocked }) {
  useAccount(state)
  const route = useRoute()
  // A link to a feature this edition does not have opens the vault (decisions/0030).
  const { features, loaded } = useEdition()
  usePageTitle(route.name === 'settings' ? 'Settings' : route.name === 'transfer' ? 'Import & export' : route.name === 'support' ? (route.page === 'new' ? 'New request' : 'Help & support')
    : route.name === 'orgs' ? (route.page === 'new' ? 'New organization' : 'My organizations') : route.name === 'console' ? 'Admin console' : 'Vault')
  if ((route.name === 'support' || route.name === 'orgs') && !loaded) return <Loading />
  if (route.name === 'settings') return <Suspense fallback={<Loading />}><Settings state={state} tab={route.tab ?? null} page={route.page ?? null} template={route.template ?? null} vault={route.vault ?? null} /></Suspense>
  if (route.name === 'transfer') return <Suspense fallback={<Loading />}><Transfer state={state} /></Suspense>
  if (route.name === 'support' && features.serviceDesk) return <Suspense fallback={<Loading />}><Support state={state} page={route.page ?? null} /></Suspense>
  if (route.name === 'orgs' && features.organizations) return <Suspense fallback={<Loading />}><Orgs state={state} page={route.page ?? null} /></Suspense>
  // The admin console (decisions/0031): it decides what this account may manage.
  if (route.name === 'console') return <Suspense fallback={<Loading />}><Console state={state} route={route} /></Suspense>
  return <Vault state={state} />
}

function AuthScreen() {
  // A first-run setup link (/app/?setup=CODE, printed in the server's log)
  // opens account creation with the code filled in.
  const [setupCode] = useState(() => new URLSearchParams(location.search).get('setup') ?? '')
  // An emailed invitation (/app/?invite=CODE) does the same for a new member.
  const [inviteCode] = useState(() => new URLSearchParams(location.search).get('invite') ?? '')
  // An emailed account-password reset link (decisions/0036): /app/#account-reset=CODE&email=…
  const [reset] = useState(() => {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''))
    const code = h.get('account-reset'), email = h.get('email')
    if (code && email) history.replaceState(null, '', location.pathname + location.search)
    return code && email ? { code, email } : null
  })
  const [view, setView] = useState<AuthView>(reset ? 'account-reset' : setupCode || inviteCode ? 'register' : 'unlock')
  // Back from the identity provider (decisions/0021): a ticket for an
  // account asks for its master password; one for a newcomer, where the
  // operator allows it, opens account creation with the address fixed.
  const [sso, setSso] = useState<{ ticket: string; email: string } | null>(null)
  const [ssoError, setSsoError] = useState(() => { const e = takeSsoReturn().error; return e ? ssoErrorMessage(e) : '' })
  useEffect(() => {
    const ticket = takeSsoReturn().ticket
    if (!ticket) return
    void api.ssoTicket(ticket).then((info) => {
      setSso({ ticket, email: info.email })
      if (!info.exists) setView('register')
    }).catch(() => setSsoError(ssoErrorMessage('expired')))
  }, [])
  // /app/admin is the admin panel's address. Signing in there is the same
  // sign-in, but the page should say where it leads.
  const forAdmin = location.pathname.startsWith('/app/admin') || location.pathname.startsWith('/app/console')
  const instance = useInstance()
  const step = view === 'unlock' ? 'Sign in' : view === 'register' ? 'Create account' : view === 'request-access' ? 'Request access' : view === 'signin-help' ? 'Help signing in' : view === 'account-reset' ? 'Reset account password' : 'Recover'

  usePageTitle(step)
  return (
    <div className="auth">
      <aside className="auth-brand">
        <a className="brand" href="/" title="Go to the Vault website"><BrandMark /></a>
        <div className="auth-pitch">
          <p className="auth-pitch-title">{t('Your passwords, readable only by you.')}</p>
          <p>Every entry is encrypted on this device before it is sent. The server stores
             ciphertext and holds no key that opens it.</p>
          <ul className="auth-points">
            <li><IconLock size={16} /> The master password never leaves this browser</li>
            <li><IconLock size={16} /> AES-256-GCM, with keys derived by Argon2id in this browser</li>
            <li><IconLock size={16} /> Names, tags and folders are encrypted too</li>
          </ul>
        </div>
        <AuthPreview />
        <p className="auth-foot">{instance && instance.name !== 'Vault' ? `${instance.name} · ` : ''}Zero-knowledge by design</p>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <a className="brand brand-compact" href="/" title="Go to the Vault website"><BrandMark /></a>
          {/* One way back per screen: to the website from the first one (and a
              reset link from an email); deeper screens carry their own "Back to sign in". */}
          {view === 'unlock' || view === 'account-reset' ? (
            <nav className="auth-nav" aria-label="Website">
              <a className="auth-home" href="/"><IconArrowLeft size={15} />{t('Back to website')}</a>
            </nav>
          ) : null}
          {view === 'unlock' ? (
            <Unlock forAdmin={forAdmin} onRegister={() => setView('register')} onRecover={() => setView('recover')}
                    onRequestAccess={() => setView('request-access')} onSigninHelp={() => setView('signin-help')}
                    sso={sso} ssoError={ssoError} onSsoCancel={() => { setSso(null); setSsoError('') }} />
          ) : view === 'register' ? (
            <Register setupCode={setupCode} inviteCode={inviteCode} sso={sso} onCancel={() => { setSso(null); setView('unlock') }}
                      onDone={() => { if (setupCode || inviteCode) history.replaceState(null, '', '/app/'); setView('unlock') }} />
          ) : view === 'account-reset' && reset ? (
            <ResetAccountPassword email={reset.email} code={reset.code} onDone={() => setView('unlock')} />
          ) : view === 'request-access' || view === 'signin-help' ? (
            <PublicRequest kind={view === 'request-access' ? 'access' : 'signin'} onCancel={() => setView('unlock')} />
          ) : (
            <Recover sso={sso} onCancel={() => setView('unlock')} />
          )}
          <SupportContact className="muted small auth-support" />
        </div>
      </main>
    </div>
  )
}

/** A drawing of an unlocked vault for the sign-in page's side: made-up items,
 *  no real names or data. Decoration only. */
function AuthPreview() {
  const items = [
    { name: 'Work email', meta: 'you@company.com', hue: 0 },
    { name: 'Bank', meta: '•••• 4821', hue: 2 },
    { name: 'Home Wi-Fi', meta: 'Network password', hue: 4 },
  ]
  return (
    <div className="auth-preview" aria-hidden="true">
      <div className="ap-card">
        <div className="ap-head"><span className="ap-dot" /><span className="ap-dot" /><span className="ap-dot" /><span className="ap-search" /></div>
        {items.map((i) => (
          <div key={i.name} className="ap-row">
            <span className={`ap-mono av-${i.hue}`}>{i.name[0]}</span>
            <span className="ap-text"><strong>{i.name}</strong><small>{i.meta}</small></span>
            <span className="ap-pill">Strong</span>
          </div>
        ))}
      </div>
      <div className="ap-badge"><IconLock size={14} /> Encrypted on this device</div>
    </div>
  )
}
