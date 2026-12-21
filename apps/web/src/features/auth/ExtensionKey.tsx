// Where the browser extension asks for a security key or passkey
// (decisions/0029). A key answers only to this server's own address, never to
// an extension, so the extension opens this page in a tab, passes it the
// server's challenge and takes back the key's signed answer. That is all that
// passes: this page never sees a password, a key or a session, and it signs
// nobody in here.

import { useEffect, useRef, useState } from 'react'

import { BrandMark, usePageTitle } from '../../lib/instance.js'
import { getAssertion, webauthnSupported } from '../../lib/webauthn.js'
import { IconAlert, IconKey } from '../../ui/icons.js'

/** Long enough for the extension to find this page; after it, nobody asked. */
const ALONE_MS = 5000

export function ExtensionKey() {
  const options = useRef<Record<string, unknown> | null>(null)
  const [listening, setListening] = useState(false)
  const [step, setStep] = useState<'opening' | 'alone' | 'ready' | 'busy' | 'sent' | 'failed'>('opening')
  const [error, setError] = useState('')
  usePageTitle('Unlock the extension')

  useEffect(() => {
    const asked = (e: Event) => {
      try { options.current = JSON.parse(String((e as CustomEvent).detail)) as Record<string, unknown> } catch { return }
      setError(webauthnSupported() ? '' : 'This browser does not support security keys here. Use a recovery code in the extension.')
      setStep('ready')
    }
    const failed = (e: Event) => { setError(String((e as CustomEvent).detail)); setStep('failed') }
    document.addEventListener('vault-extension:ask', asked)
    document.addEventListener('vault-extension:failed', failed)
    setListening(true)
    const alone = window.setTimeout(() => setStep((s) => (s === 'opening' ? 'alone' : s)), ALONE_MS)
    return () => {
      document.removeEventListener('vault-extension:ask', asked)
      document.removeEventListener('vault-extension:failed', failed)
      window.clearTimeout(alone)
    }
  }, [])

  // The extension closes this tab when it unlocks. If it has gone away, say so.
  useEffect(() => {
    if (step !== 'sent') return
    const quiet = window.setTimeout(() => { setError('The extension did not answer.'); setStep('failed') }, 30_000)
    return () => window.clearTimeout(quiet)
  }, [step])

  async function use() {
    if (!options.current) return
    setError(''); setStep('busy')
    try {
      const answer = await getAssertion(options.current)
      setStep('sent')
      document.dispatchEvent(new CustomEvent('vault-extension:answer', { detail: JSON.stringify(answer) }))
    } catch {
      setError('The key did not answer. Try again.')
      setStep('ready')
    }
  }

  return (
    <div className="auth share-page" {...(listening ? { 'data-extension-key': 'listening' } : {})}>
      <main className="auth-main">
        <div className="auth-card share-card">
          <a className="brand" href="/" title="Go to the Vault website"><BrandMark /></a>
          {step === 'alone' ? <>
            <h1 className="auth-title">Nothing to do here</h1>
            <p className="auth-sub">The Vault browser extension opens this page when you unlock it with a security key or passkey. It has not asked for one now.</p>
            <a className="btn btn-secondary btn-block" href="/app/">Open Vault</a>
          </> : step === 'failed' ? <>
            <h1 className="auth-title">The extension is still locked</h1>
            <p className="alert alert-error" role="alert"><IconAlert size={16} />{error}</p>
            <p className="auth-sub">Close this tab, open the extension from the toolbar and unlock again.</p>
          </> : <>
            <h1 className="auth-title">Unlock the Vault extension</h1>
            <p className="auth-sub">Touch your security key, or confirm with this device&apos;s passkey, when your browser asks. Continue only if you just chose this in the extension.</p>
            {error ? <p className="alert alert-error" role="alert"><IconAlert size={16} />{error}</p> : null}
            <button type="button" className="btn btn-primary btn-block" disabled={step !== 'ready'} onClick={() => void use()}>
              {step === 'ready' ? <><IconKey size={16} />Use my key</> : <><span className="spinner" />{step === 'opening' ? 'Connecting to the extension…' : step === 'busy' ? 'Waiting for your key…' : 'Unlocking the extension…'}</>}
            </button>
          </>}
        </div>
      </main>
    </div>
  )
}
