// Two-factor recovery codes: how many are left, issuing new ones, and the
// list shown once when they are made. They belong to the account, not to the
// authenticator app: someone with only a security key has them too.

import { useState } from 'react'

import { api } from '../../lib/api.js'
import { useStay } from '../../lib/router.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconCheck, IconCopy, IconKey } from '../../ui/icons.js'
import { Check, PasswordInput, useToast } from '../../ui/kit.js'
import type { TwoFactorStatus } from './TwoFactor.js'
import { proveCurrent } from './prove.js'
import { secondFactorError, withSecondFactor } from './second.js'

export function RecoveryCodes({ state, status, reload }: { state: session.Unlocked; status: TwoFactorStatus | null; reload: () => void }) {
  const [view, setView] = useState<'idle' | 'ask' | string[]>('idle')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reset = () => { setView('idle'); setPassword(''); setCode(''); setError('') }
  if (!status?.enabled && !Array.isArray(view)) return null
  const left = status?.recoveryCodesLeft ?? 0
  const hasKeys = (status?.keys ?? []).length > 0

  async function issue(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const authKey = await proveCurrent(state, password)
      const { recoveryCodes } = await withSecondFactor(code, async (second) => api.twoFactor.recoveryCodes(await session.token(), authKey, second))
      setPassword(''); setCode('')
      setView(recoveryCodes)
      reload()
    } catch (err) { setError(secondFactorError(err, 'Could not issue new codes.')) } finally { setBusy(false) }
  }

  return (
    <section className="settings-card" aria-labelledby="s-codes">
      <div className="settings-card-head"><IconKey size={18} /><h2 id="s-codes">Two-factor recovery codes</h2>
        {Array.isArray(view) ? null : <span className={`pill ${left > 3 ? 'pill-ok' : 'pill-warn'}`}>{left} left</span>}</div>
      {view === 'idle' ? (
        <>
          <p className="muted small">For signing in without your phone or security key. Each code works once. These are not the recovery key, which replaces a forgotten master password.</p>
          {left <= 3 ? <p className="alert alert-warn"><IconAlert size={16} /><span>{left ? 'You are running low on recovery codes.' : 'You have no recovery codes left.'} Issue new ones.</span></p> : null}
          <div className="settings-actions"><button className="btn btn-secondary" onClick={() => setView('ask')}>New recovery codes</button></div>
        </>
      ) : view === 'ask' ? (
        <form onSubmit={(e) => void issue(e)}>
          <p className="muted small">New codes replace all the old ones. Confirm with your master password and your second factor.</p>
          <div className="grid-2">
            <div className="field"><label htmlFor="rc-pw">Master password</label><PasswordInput id="rc-pw" autoComplete="current-password" required autoFocus value={password} onChange={setPassword} /></div>
            <div className="field"><label htmlFor="rc-code">{hasKeys ? 'Code (leave empty to use a key)' : 'Code from your app, or a recovery code'}</label>
              <input id="rc-code" autoComplete="one-time-code" spellCheck={false} required={!hasKeys} value={code} onChange={(e) => setCode(e.target.value)} /></div>
          </div>
          {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !password || (!hasKeys && !code)}>{busy ? <span className="spinner" /> : null}Issue new codes</button>
          </div>
        </form>
      ) : <NewCodes codes={view} onDone={reset} />}
    </section>
  )
}

/** The codes themselves, shown once. The page cannot be left by accident
 *  before they are saved. */
export function NewCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const toast = useToast()
  const [saved, setSaved] = useState(false)
  useStay(true, () => toast('Save your recovery codes first, then choose Done.', 'error'))
  const text = `Vault recovery codes for ${location.hostname}\nEach code works once.\n\n${codes.join('\n')}\n`
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'vault-recovery-codes.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  return (
    <div>
      <p className="alert alert-warn"><IconAlert size={16} /><span>Save these now: they are shown once. Each lets you sign in once without your phone or key. Any earlier codes have stopped working.</span></p>
      <ul className="codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
      <div className="settings-actions settings-actions-left">
        <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
          try { await navigator.clipboard.writeText(text); toast('Recovery codes copied') } catch { toast('The browser refused clipboard access', 'error') }
        }}><IconCopy size={15} />Copy</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={download}>Download .txt</button>
      </div>
      <Check checked={saved} onChange={setSaved}>I have saved these recovery codes somewhere safe.</Check>
      <div className="settings-actions">
        <button className="btn btn-primary" disabled={!saved} onClick={onDone}><IconCheck size={16} />Done</button>
      </div>
    </div>
  )
}
