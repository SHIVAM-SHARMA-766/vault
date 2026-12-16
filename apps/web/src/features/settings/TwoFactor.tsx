// Two-factor sign-in settings: turn on with an authenticator app (QR code or
// key typed in), or turn it off. Every change re-proves the master password,
// and turning off also needs a second factor — checked by the server
// (decisions/0011). Recovery codes have their own card (RecoveryCodes).

import { useMemo, useState } from 'react'

import { encodeQr, qrPath } from '@vault/core'

import { api } from '../../lib/api.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconShield } from '../../ui/icons.js'
import { PasswordInput, useToast } from '../../ui/kit.js'
import { proveCurrent } from './prove.js'
import { NewCodes } from './RecoveryCodes.js'
import { secondFactorError, withSecondFactor } from './second.js'

export interface TwoFactorStatus {
  /** Any second factor: the authenticator app or a key. */
  enabled: boolean
  /** The authenticator app (TOTP) in particular. */
  totp?: boolean
  recoveryCodesLeft: number
  keys?: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[]
}

type View =
  | { kind: 'idle' }
  | { kind: 'password'; then: 'setup' | 'disable' }
  | { kind: 'scan'; secret: string }
  | { kind: 'codes'; codes: string[] }

export function TwoFactor({ state, status, required = false, reload }: { state: session.Unlocked; status: TwoFactorStatus | null; /** This server asks everyone for a second factor. */ required?: boolean; reload: () => void }) {
  const toast = useToast()
  const [view, setView] = useState<View>({ kind: 'idle' })
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const reset = () => { setView({ kind: 'idle' }); setPassword(''); setCode(''); setError('') }
  // The app in particular; keys have their own card (SecurityKeys).
  const app = status ? (status.totp ?? status.enabled) : false
  const hasKeys = (status?.keys ?? []).length > 0

  function explain(err: unknown) {
    setError(secondFactorError(err, 'That did not work.'))
  }

  async function withPassword(then: 'setup' | 'disable') {
    setError('')
    setBusy(true)
    try {
      const authKey = await proveCurrent(state, password)
      if (then === 'setup') {
        const { secret } = await api.twoFactor.setup(await session.token(), authKey)
        setView({ kind: 'scan', secret })
      } else {
        await withSecondFactor(code, async (second) => api.twoFactor.disable(await session.token(), authKey, second))
        toast(hasKeys ? 'Authenticator app removed. Your keys still protect your sign-in.' : 'Two-factor sign-in is off')
        reset()
        reload()
      }
      setPassword('')
      setCode('')
    } catch (err) {
      explain(err)
    } finally {
      setBusy(false)
    }
  }

  async function confirmScan() {
    setError('')
    setBusy(true)
    try {
      const { recoveryCodes } = await api.twoFactor.enable(await session.token(), code.replace(/\s/g, ''))
      setCode('')
      setView({ kind: 'codes', codes: recoveryCodes })
      reload()
    } catch (err) {
      explain(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings-card" aria-labelledby="s-2fa">
      <div className="settings-card-head">
        <IconShield size={18} /><h2 id="s-2fa">Authenticator app</h2>
        {status ? <span className={`pill ${app ? 'pill-ok' : ''}`}>{app ? 'On' : 'Off'}</span> : null}
      </div>

      {view.kind === 'idle' ? (
        <>
          <p className="muted small">
            {app
              ? 'Signing in asks for a code from your authenticator app after your account password.'
              : 'Ask for a code from an authenticator app (such as Aegis, Google Authenticator or 2FAS) after your account password. Someone who learns your passwords still cannot sign in on a new device.'}
          </p>
          <div className="settings-actions">
            {app ? (
              <button className="btn btn-danger-ghost" onClick={() => setView({ kind: 'password', then: 'disable' })}>Turn off</button>
            ) : (
              <button className="btn btn-primary" disabled={!status} onClick={() => setView({ kind: 'password', then: 'setup' })}>Turn on</button>
            )}
          </div>
        </>
      ) : null}

      {view.kind === 'password' ? (
        <form onSubmit={(e) => { e.preventDefault(); void withPassword(view.then) }}>
          <p className="muted small">
            {view.then === 'setup' ? 'Confirm it is you to begin.' : 'Turning it off needs your master password and your second factor.'}
          </p>
          {view.then === 'disable' && !hasKeys ? <LastFactor required={required} /> : null}
          <div className="field">
            <label htmlFor="tf-password">Master password</label>
            <PasswordInput id="tf-password" autoComplete="current-password" required autoFocus value={password} onChange={setPassword} />
          </div>
          {view.then !== 'setup' ? (
            <div className="field">
              <label htmlFor="tf-current">{hasKeys ? 'Code from your app, or a recovery code (leave empty to use a key)' : 'Code from your app, or a recovery code'}</label>
              <input id="tf-current" autoComplete="one-time-code" spellCheck={false} required={!hasKeys} value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
          ) : null}
          {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
            <button type="submit" className={`btn ${view.then === 'disable' ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !password || (view.then !== 'setup' && !hasKeys && !code)}>
              {busy ? <span className="spinner" /> : null}{view.then === 'setup' ? 'Continue' : 'Turn off'}
            </button>
          </div>
        </form>
      ) : null}

      {view.kind === 'scan' ? (
        <Scan secret={view.secret} email={state.email} code={code} setCode={setCode} busy={busy} error={error}
              onConfirm={confirmScan} onCancel={reset} />
      ) : null}

      {view.kind === 'codes' ? <NewCodes codes={view.codes} onDone={reset} /> : null}
    </section>
  )
}

/** Said before the last second factor goes. */
export function LastFactor({ required }: { required: boolean }) {
  return (
    <p className="alert alert-warn"><IconAlert size={16} /><span>This is your only second factor. Without it, your account password and master password are enough to sign in, and your recovery codes stop working.
      {required ? ' This server asks everyone to use two-factor sign-in.' : ''}</span></p>
  )
}

function Scan({ secret, email, code, setCode, busy, error, onConfirm, onCancel }: {
  secret: string; email: string; code: string; setCode: (v: string) => void
  busy: boolean; error: string; onConfirm: () => void; onCancel: () => void
}) {
  // The label names this server, because a self-hosted Vault can be one of
  // several in the same app.
  const issuer = `Vault (${location.hostname})`
  const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
  const qr = useMemo(() => encodeQr(uri, 'M'), [uri])
  const quiet = 4
  return (
    <form onSubmit={(e) => { e.preventDefault(); onConfirm() }}>
      <ol className="steps-list">
        <li>Scan this with your authenticator app, or type the key in.</li>
        <li>Enter the six-digit code it shows.</li>
      </ol>
      <div className="scan">
        <svg className="qr" viewBox={`0 0 ${qr.size + quiet * 2} ${qr.size + quiet * 2}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
          <rect width="100%" height="100%" fill="#fff" />
          <path d={qrPath(qr, quiet)} fill="#000" />
        </svg>
        <div className="scan-side">
          <span className="field-label">Key, if you cannot scan</span>
          <code className="secret-key">{secret.match(/.{1,4}/g)?.join(' ')}</code>
          <div className="field">
            <label htmlFor="tf-new">Six-digit code</label>
            <input id="tf-new" className="code-input" inputMode="numeric" autoComplete="one-time-code" autoFocus
                   placeholder="123 456" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
        </div>
      </div>
      {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
      <div className="settings-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !/^\d{6}$/.test(code.replace(/\s/g, ''))}>
          {busy ? <span className="spinner" /> : null}Turn on
        </button>
      </div>
    </form>
  )
}
