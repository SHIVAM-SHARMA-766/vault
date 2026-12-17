// Account settings, in sections with their own addresses (/app/settings,
// /app/settings/security, …): the account and its keys, sign-in security,
// preferences, and emergency access. Every change that weakens the account's
// hold on itself asks for the current master password again, and the server
// checks that proof (services/api/src/routes/auth.ts).

import { useEdition } from '../../lib/instance.js'
import { useEffect, useState } from 'react'

import { belowMinimum, passwordStrength } from '@vault/core'
import { changePassword, rotateRecoveryKey } from '@vault/crypto'

import { newKdfCost } from '../../lib/kdf.js'

import { ApiError, api } from '../../lib/api.js'
import * as session from '../../lib/session.js'
import { href, navigate, useStay } from '../../lib/router.js'
import { IconAlert, IconArrowLeft, IconCheck, IconDownload, IconKey, IconLock, IconShield, IconSliders, IconUser, IconUsers } from '../../ui/icons.js'
import { LoadFailed, Check, CopyButton, PasswordInput, StrengthMeter, useToast } from '../../ui/kit.js'
import { SectionChips } from '../../ui/SectionChips.js'
import { Shell } from '../../ui/Shell.js'
import { proveCurrent } from './prove.js'
import { secretKeyFor } from '../../lib/secretkey.js'
import { SecretKey } from './SecretKey.js'
import { Activity, Devices } from './Devices.js'
import { Backups } from './Backups.js'
import { DeleteAccount } from './DeleteAccount.js'
import { AddContact, Emergency, EmergencyVault } from './Emergency.js'
import { ShareLinks } from './ShareLinks.js'
import { AccountPassword } from './AccountPassword.js'
import { KdfUpgrade } from './KdfUpgrade.js'
import { PasskeyUnlock, type UnlockPasskey } from './PasskeyUnlock.js'
import { SecurityKeys } from './SecurityKeys.js'
import { Travel } from './Travel.js'
import { TemplatePage, templateTitle } from './Templates.js'
import * as prefs from '../../lib/prefs.js'
import { Preferences } from './Preferences.js'
import { RecoveryCodes } from './RecoveryCodes.js'
import { TwoFactor, type TwoFactorStatus } from './TwoFactor.js'
import { day } from '../../lib/format.js'
import { t } from '../../lib/i18n.js'
import { fingerprintOf } from '../orgs/trust.js'

const MIN_LENGTH = 12

const TABS = [
  { id: 'account', label: 'Account', Icon: IconUser, intro: 'Your sign-in details, master password and keys.' },
  { id: 'security', label: 'Security', Icon: IconShield, intro: 'Two-factor sign-in, the devices signed in to your account, and recent activity.' },
  { id: 'preferences', label: 'Preferences', Icon: IconSliders, intro: 'How Vault looks and behaves. Saved encrypted, so they follow you to every device.' },
  { id: 'backups', label: 'Backups', Icon: IconDownload, intro: 'Your own encrypted backups, on your schedule, kept here or in your own storage.' },
  { id: 'emergency', label: 'Emergency access', Icon: IconUsers, intro: 'People you trust to reach your vault if something happens to you, and the vaults others have left to you.' },
] as const
type Tab = (typeof TABS)[number]['id']

export function Settings({ state, tab: requested, page = null, template = null, vault = null }: { state: session.Unlocked; tab: string | null; page?: 'new' | null; template?: string | null; vault?: string | null }) {
  const [me, setMe] = useState<{ createdAt: string; fingerprint: string | null; twoFactor: TwoFactorStatus; passkeys: UnlockPasskey[]; account: { set: boolean; setAt?: string }; policy: { minPasswordScore: number; requireTwoFactor: boolean }; policyGap: string | null } | null>(null)
  const [meError, setMeError] = useState('')
  const [version, setVersion] = useState(0)
  // Emergency access needs a second account (decisions/0030).
  const { features } = useEdition()
  const tabs = TABS.filter((t) => t.id !== 'emergency' || features.emergencyAccess)
  const tab: Tab = tabs.find((t) => t.id === requested)?.id ?? 'account'
  const info = TABS.find((t) => t.id === tab)!
  // Adding a trusted contact has a page of its own, under Emergency access.
  const adding = tab === 'emergency' && page === 'new'
  // And reading a vault someone left you, read only.
  const reading = tab === 'emergency' && !adding && vault ? vault : null
  // So does making or changing an item template, under Preferences.
  const templatePage = tab === 'preferences' && template ? template : null
  const myTemplates = prefs.usePrefs().templates
  const go = (t: Tab) => navigate(href({ name: 'settings', tab: t === 'account' ? null : t }))

  useEffect(() => {
    void (async () => {
      try {
        const info = await api.me(await session.token())
        const fingerprint = info.identity ? await fingerprintOf(info.identity.publicKey, info.identity.signingPublicKey ?? null) : null
        setMe({ createdAt: info.createdAt, fingerprint, twoFactor: info.twoFactor, passkeys: info.passkeys ?? [], account: info.account ?? { set: false }, policy: info.policy, policyGap: info.policyGap })
        // Turning on two-factor here may close a policy gap; the vault's
        // banner follows.
        session.patch({ policyGap: info.policyGap })
        setMeError('')
      } catch (err) { setMeError(err instanceof Error ? err.message : 'Could not load your account.') }
    })()
  }, [version])

  return (
    <Shell state={state}>
      <div className="admin-layout">
        <nav className="sidebar" aria-label="Settings sections">
          {tabs.map(({ id, label, Icon }) => (
            <button key={id} className={`side-item ${tab === id ? 'side-active' : ''}`} onClick={() => go(id)} aria-current={tab === id ? 'page' : undefined}>
              <Icon size={16} /><span>{t(label)}</span>
            </button>
          ))}
          <div className="sidebar-foot">
            <IconLock size={14} /> Changes are made in this browser and proved to the server. Your master password and keys never leave it.
          </div>
        </nav>

        <SectionChips className="admin-chips" label={t('Settings')} items={tabs.map(({ id, label }) => ({ id, label: t(label) }))} active={tab} onGo={(id) => go(id as typeof tab)} />

        <main className="settings">
          <div className="settings-head">
            {adding ? <>
              <button type="button" className="back-link entity-back" onClick={() => go('emergency')}><IconArrowLeft size={16} />{t(info.label)}</button>
              <h1>Add a trusted contact</h1>
              <p className="muted">They need an account on this server. They accept, then you confirm them by fingerprint; until then they can open nothing.</p>
            </> : reading ? <>
              <button type="button" className="back-link entity-back" onClick={() => go('emergency')}><IconArrowLeft size={16} />{t(info.label)}</button>
              <h1>A vault left to you</h1>
              <p className="muted">Read only: nothing here can be changed. Its owner can see in their account activity that it was opened.</p>
            </> : templatePage ? <>
              <button type="button" className="back-link entity-back" onClick={() => go('preferences')}><IconArrowLeft size={16} />{t(info.label)}</button>
              <h1>{templateTitle(templatePage, myTemplates)}</h1>
              <p className="muted">A kind of item of your own: a type to start from and the fields to fill in. New item offers it beside the built-in types.</p>
            </> : <>
              <h1>{t(info.label)}</h1>
              <p className="muted">{info.intro}</p>
            </>}
          </div>

          {meError && (tab === 'account' || tab === 'security') ? <LoadFailed error={me ? meError : `Your sign-in settings could not be loaded, so they cannot be changed right now. ${meError}`} onRetry={() => setVersion((v) => v + 1)} /> : null}
          {me?.policyGap ? <p className="alert alert-warn"><IconAlert size={16} /><span>{me.policyGap}</span></p> : null}

          {tab === 'account' ? <>
            <ProfileCard state={state} me={me} />
            <ChangePassword state={state} minScore={me?.policy.minPasswordScore ?? 0} passkeys={me?.passkeys.length ?? 0} />
            <RotateRecovery state={state} />
            <SecretKey state={state} />
            <section className="settings-card" aria-labelledby="s-identity">
              <div className="settings-card-head"><IconShield size={18} /><h2 id="s-identity">Identity key</h2></div>
              <p className="muted small">
                When someone shares with you, they encrypt to this key. If they ever want to check it really is
                yours, compare this fingerprint with them over a channel you trust — in person or on a call.
              </p>
              <div className="fingerprint">
                {me?.fingerprint ? <code>{me.fingerprint}</code> : <span className="muted">{me ? 'Being created — unlock again to see it.' : meError ? 'Could not be loaded.' : 'Loading…'}</span>}
                {me?.fingerprint ? <CopyButton value={me.fingerprint} label="Fingerprint" /> : null}
              </div>
            </section>
            <DeleteAccount state={state} status={me?.twoFactor ?? null} />
          </> : null}

          {tab === 'security' ? <>
            <AccountPassword state={state} status={me?.account ?? null} reload={() => setVersion((v) => v + 1)} />
            <KdfUpgrade state={state} />
            <PasskeyUnlock state={state} passkeys={me?.passkeys ?? null} reload={() => setVersion((v) => v + 1)} />
            <TwoFactor state={state} status={me?.twoFactor ?? null} required={me?.policy.requireTwoFactor ?? false} reload={() => setVersion((v) => v + 1)} />
            <SecurityKeys state={state} status={me?.twoFactor ?? null} required={me?.policy.requireTwoFactor ?? false} reload={() => setVersion((v) => v + 1)} />
            <RecoveryCodes state={state} status={me?.twoFactor ?? null} reload={() => setVersion((v) => v + 1)} />
            <Devices />
            <Travel state={state} />
            <ShareLinks vaultKey={state.vaultKey} />
            <Activity />
          </> : null}

          {tab === 'preferences' ? (templatePage ? <TemplatePage key={templatePage} state={state} id={templatePage} /> : <Preferences state={state} />) : null}
          {tab === 'backups' ? <Backups /> : null}
          {tab === 'emergency' ? (adding ? <AddContact state={state} onClose={() => go('emergency')} />
            : reading ? <EmergencyVault key={reading} state={state} id={reading} />
            : <Emergency state={state} onAdd={() => navigate(href({ name: 'settings', tab: 'emergency', page: 'new' }))} />) : null}
        </main>
      </div>
    </Shell>
  )
}

function ChangePassword({ state, minScore, passkeys }: { state: session.Unlocked; minScore: number; passkeys: number }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (next.length < MIN_LENGTH) return setError(`The new master password must be at least ${MIN_LENGTH} characters.`)
    const weak = belowMinimum(next, minScore)
    if (weak) return setError(weak)
    if (next !== confirm) return setError('The new passwords do not match.')
    if (next === current) return setError('The new master password is the same as the current one.')
    setBusy(true)
    try {
      const currentAuthKey = await proveCurrent(state, current)
      // Only the vault key is rewrapped. No entry is re-encrypted (decisions/0001).
      // The secret key, if the account has one, stays (decisions/0027).
      const sk = await secretKeyFor(state.email, state.kdf)
      const changed = await changePassword(next, state.vaultKey, await newKdfCost(), sk)
      sk?.fill(0)
      const res = await api.changePassword(await session.token(), {
        currentAuthKey, newAuthKey: changed.authKey, kdf: changed.kdf, wrappedVaultKey: changed.wrappedVaultKey,
      })
      session.patch({
        kdf: changed.kdf, accessToken: res.accessToken, refreshToken: res.refreshToken,
        accessExpiresAt: session.expiresAtFrom(res),
      })
      void api.passwordScore(res.accessToken, passwordStrength(next).score).catch(() => {})
      setCurrent(''); setNext(''); setConfirm(''); setOpen(false)
      toast('Master password changed. Other devices have been signed out.')
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'The current master password is wrong.'
        : err instanceof Error ? err.message : 'Could not change the master password.')
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => { setOpen(false); setCurrent(''); setNext(''); setConfirm(''); setError('') }
  if (!open) {
    return (
      <section className="settings-card setting-row" aria-labelledby="s-password">
        <div className="setting-row-icon"><IconLock size={18} /></div>
        <div className="setting-row-text">
          <h2 id="s-password">Master password</h2>
          <p className="muted small">Opens your vault. Only you know it: it cannot be reset by email, only replaced while you still know it.</p>
        </div>
        <button id="cp-open" className="btn btn-secondary" onClick={() => setOpen(true)}>Change</button>
      </section>
    )
  }

  return (
    <form className="settings-card" onSubmit={submit} aria-labelledby="s-password">
      <div className="settings-card-head"><IconLock size={18} /><h2 id="s-password">Master password</h2></div>
      <p className="muted small">Changing it signs out every other device. Your entries are not re-encrypted, so it takes a moment, not minutes. Choose something different from your account password.</p>
      {passkeys ? <p className="hint">{passkeys === 1 ? 'Your passkey still unlocks' : `Your ${passkeys} passkeys still unlock`} the vault after this. If someone may have had one, remove it under Security.</p> : null}
      <div className="field">
        <label htmlFor="cp-current">Current master password</label>
        <PasswordInput id="cp-current" autoComplete="current-password" required value={current} onChange={setCurrent} />
      </div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="cp-new">New master password</label>
          <PasswordInput id="cp-new" autoComplete="new-password" required value={next} onChange={setNext} />
          <StrengthMeter password={next} />
        </div>
        <div className="field">
          <label htmlFor="cp-confirm">Confirm new master password</label>
          <PasswordInput id="cp-confirm" autoComplete="new-password" required value={confirm} onChange={setConfirm} />
        </div>
      </div>
      {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
      <div className="settings-actions">
        <button className="btn btn-secondary" type="button" onClick={cancel}>Cancel</button>
        <button className="btn btn-primary" type="submit" disabled={busy || !current || !next || !confirm}>
          {busy ? <><span className="spinner" />Changing…</> : 'Change master password'}
        </button>
      </div>
    </form>
  )
}

function RotateRecovery({ state }: { state: session.Unlocked }) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issued, setIssued] = useState('')
  const [saved, setSaved] = useState(false)
  const toast = useToast()
  useStay(issued !== '', () => toast('Save your new recovery key first, then choose Done.', 'error'))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const currentAuthKey = await proveCurrent(state, current)
      const next = await rotateRecoveryKey(state.vaultKey)
      await api.rotateRecovery(await session.token(), {
        currentAuthKey, recoveryAuthKey: next.recoveryAuthKey, wrappedVaultKeyForRecovery: next.wrappedVaultKeyForRecovery,
      })
      setIssued(next.recoveryKey)
      setCurrent('')
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'The master password is wrong.'
        : err instanceof Error ? err.message : 'Could not issue a new recovery key.')
    } finally {
      setBusy(false)
    }
  }

  if (issued) {
    return (
      <section className="settings-card" aria-labelledby="s-recovery">
        <div className="settings-card-head"><IconKey size={18} /><h2 id="s-recovery">Your new recovery key</h2></div>
        <p className="alert alert-warn"><IconAlert size={16} /><span>The old recovery key no longer works. Store this one somewhere safe, off this device. It is shown once.</span></p>
        <div className="recovery-key"><code>{issued}</code><CopyButton value={issued} label="Recovery key" /></div>
        <Check checked={saved} onChange={setSaved}>I have stored the new recovery key somewhere safe.</Check>
        <div className="settings-actions">
          <button className="btn btn-primary" disabled={!saved} onClick={() => { setIssued(''); setSaved(false); setOpen(false) }}><IconCheck size={16} />Done</button>
        </div>
      </section>
    )
  }

  if (!open) {
    return (
      <section className="settings-card setting-row" aria-labelledby="s-recovery">
        <div className="setting-row-icon"><IconKey size={18} /></div>
        <div className="setting-row-text">
          <h2 id="s-recovery">Recovery key</h2>
          <p className="muted small">The only way back in if you forget your master password. Issue a new one if the old one may have been seen.</p>
        </div>
        <button id="rk-open" className="btn btn-secondary" onClick={() => setOpen(true)}>Issue new</button>
      </section>
    )
  }

  return (
    <form className="settings-card" onSubmit={submit} aria-labelledby="s-recovery">
      <div className="settings-card-head"><IconKey size={18} /><h2 id="s-recovery">Recovery key</h2></div>
      <p className="muted small">
        The only way back in if you forget your master password. Issue a new one if the old one may have been
        seen, or if you have lost it while you still know your password. The old one stops working at once.
      </p>
      <div className="field">
        <label htmlFor="rk-current">Master password</label>
        <PasswordInput id="rk-current" autoComplete="current-password" required value={current} onChange={setCurrent} />
      </div>
      {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
      <div className="settings-actions">
        <button className="btn btn-secondary" type="button" onClick={() => { setOpen(false); setCurrent(''); setError('') }}>Cancel</button>
        <button className="btn btn-primary" type="submit" disabled={busy || !current}>
          {busy ? <><span className="spinner" />Issuing…</> : 'Issue a new recovery key'}
        </button>
      </div>
    </form>
  )
}

/** The account at a glance: who, since when, and a short security checkup
 *  whose items link to where each is fixed. */
function ProfileCard({ state, me }: { state: session.Unlocked; me: { createdAt: string; twoFactor: TwoFactorStatus; passkeys: UnlockPasskey[]; account: { set: boolean } } | null }) {
  const role = state.role && state.role !== 'user' ? state.role[0]!.toUpperCase() + state.role.slice(1) : 'Member'
  const checks = me ? [
    { ok: me.account.set, label: 'Account password', fix: 'Set one' },
    { ok: me.twoFactor.enabled, label: 'Two-factor sign-in', fix: 'Turn on' },
    { ok: me.passkeys.length > 0, label: 'Passkey unlock', fix: 'Add one', optional: true },
  ] : []
  const done = checks.filter((c) => c.ok).length
  return (
    <section className="settings-card profile-card" aria-labelledby="s-account">
      <div className="profile-main">
        <span className="profile-avatar" aria-hidden="true">{(state.email[0] ?? '?').toUpperCase()}</span>
        <div className="profile-id">
          <h2 id="s-account">{state.email}</h2>
          <p className="muted small"><span className="pill">{role}</span> Member since {me ? day(me.createdAt) : '…'}</p>
        </div>
      </div>
      {me ? (
        <div className="checkup" aria-label="Security checkup">
          <p className="checkup-head"><strong>Security checkup</strong><span className="muted small">{done} of {checks.length} done</span></p>
          <ul>
            {checks.map((c) => (
              <li key={c.label} className={c.ok ? 'is-ok' : c.optional ? 'is-optional' : 'is-todo'}>
                <span className="checkup-dot" aria-hidden="true">{c.ok ? <IconCheck size={12} /> : null}</span>
                <span>{c.label}</span>
                {c.ok ? <span className="muted small">On</span> : <button className="link" onClick={() => navigate(href({ name: 'settings', tab: 'security' }))}>{c.fix}</button>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
