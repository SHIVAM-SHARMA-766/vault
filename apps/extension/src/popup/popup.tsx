// The toolbar popup: choose the server, unlock, find an item, fill or copy.
// Everything secret stays in the background; the popup is handed a value only
// when the person copies it.

import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { INLINE_ORIGINS, type DetailField, type ItemDetail, type ItemSummary, type KeyOffer, type SecondFactorInput, type StateReply, ask } from '../messages.js'

type Tab = { id: number; url: string } | null

async function activeTab(): Promise<Tab> {
  // Opened from the toolbar, the popup acts on the active tab. A test opens it
  // as a page and names the tab instead; the background checks that tab's URL
  // itself before filling, so the parameter grants nothing.
  const named = Number(new URLSearchParams(location.search).get('tab'))
  const tab = named ? await chrome.tabs.get(named) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
  return tab?.id && tab.url ? { id: tab.id, url: tab.url } : null
}

function App() {
  const [state, setState] = useState<StateReply | null>(null)
  const [error, setError] = useState('')
  const refresh = () => ask({ type: 'state' }).then(setState).catch((e: Error) => setError(e.message))
  useEffect(() => { void refresh() }, [])

  if (error) return <p className="alert" role="alert">{error}</p>
  if (!state) return <p className="muted pad">Loading…</p>
  if (!state.server) return <Setup onDone={refresh} />
  if (state.locked && state.key && 'waiting' in state.key) return <KeyWaiting state={state} onChange={refresh} />
  if (state.locked) return <Unlock state={state} onDone={refresh} />
  return <Vault state={state} onLock={refresh} />
}

function Setup({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    let origin: string
    try { origin = new URL(/^[a-z]+:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`).origin } catch { return setError('That is not a web address.') }
    setBusy(true)
    try {
      // Permission for this one origin, asked now, while the person is
      // looking at the address they typed.
      const granted = await chrome.permissions.request({ origins: [`${origin}/*`] })
      if (!granted) return setError('Without that permission the extension cannot reach your server.')
      const res = await ask({ type: 'setServer', url: origin })
      if (!res.ok) return setError(res.error)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally { setBusy(false) }
  }

  return (
    <form className="pad" onSubmit={submit}>
      <Brand />
      <h1>Connect to your Vault</h1>
      <p className="muted">The address you open Vault at, for example <code>https://vault.example.com</code>. The extension will ask to reach that address and no other.</p>
      <label htmlFor="server">Server address</label>
      <input id="server" type="url" inputMode="url" autoFocus required placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
      {error ? <p className="alert" role="alert">{error}</p> : null}
      <button className="primary block" type="submit" disabled={busy || !url.trim()}>{busy ? 'Connecting…' : 'Connect'}</button>
    </form>
  )
}

/** The key is being asked for in the Vault tab. A toolbar popup closes when
 *  that tab opens; this is what it shows when opened again meanwhile. */
function KeyWaiting({ state, onChange }: { state: StateReply; onChange: () => void }) {
  useEffect(() => {
    const again = window.setInterval(onChange, 700)
    return () => window.clearInterval(again)
  }, [])
  return (
    <div className="pad">
      <Brand name={state.serverName} />
      <h1>Waiting for your key</h1>
      <p className="muted" role="status">Go to the Vault tab that opened and choose <strong>Use my key</strong>. Nothing you typed is sent to that tab.</p>
      <button type="button" className="block" onClick={() => { void ask({ type: 'cancelKey' }).then(onChange) }}>Cancel</button>
    </div>
  )
}

function Unlock({ state, onDone }: { state: StateReply; onDone: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [needKey, setNeedKey] = useState(false)
  /** Unlocking with a key works once per touch, so the secret key is asked for before it. */
  const [mayNeedKey, setMayNeedKey] = useState(false)
  const [second, setSecond] = useState<string[] | null>(null)
  const [code, setCode] = useState('')
  const [way, setWay] = useState<'key' | 'totp' | 'recovery'>('totp')
  const [offer, setOffer] = useState<KeyOffer | undefined>()
  const [refused, setRefused] = useState(false)
  // Step one of signing in (decisions/0036).
  const [accountPassword, setAccountPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Why the last try with a key stopped, however soon that was.
  const stopped = state.key && 'error' in state.key ? state.key.error : ''
  useEffect(() => { if (stopped) setError(stopped) }, [state])

  useEffect(() => {
    void chrome.storage.local.get('lastEmail').then((r) => { if (typeof r['lastEmail'] === 'string') setEmail(r['lastEmail']) })
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const factor: SecondFactorInput | undefined = second && code.trim() ? (way === 'recovery' ? { recoveryCode: code.trim() } : { totpCode: code.replace(/\s+/g, '') }) : undefined
      const typed = { email, password, ...(accountPassword ? { accountPassword } : {}), ...(secretKey.trim() ? { secretKey } : {}) }
      // The popup closes as the Vault tab opens, so the address is kept first.
      if (second && way === 'key') await chrome.storage.local.set({ lastEmail: email.trim() })
      const res = second && way === 'key' ? await ask({ type: 'unlockWithKey', ...typed, ...(offer ? { offer } : {}) })
        : await ask({ type: 'unlock', ...typed, ...(factor ? { second: factor } : {}) })
      if (res.ok) {
        await chrome.storage.local.set({ lastEmail: email.trim() })
        setPassword(''); setAccountPassword(''); setSecretKey(''); setCode('')
        // A challenge works once: another try starts from the passwords.
        setSecond(null); setOffer(undefined)
        onDone()
        return
      }
      // Being asked for the second factor is the next step, not an error.
      const asked = !!res.needSecond?.length
      setError(asked && !second ? '' : res.error)
      if (res.secretKeyMissing && res.key) setMayNeedKey(true)
      if (res.needSecretKey) setNeedKey(true)
      if (res.heldButRefused) setRefused(true)
      if (res.needSecond && asked) {
        setSecond(res.needSecond)
        setOffer(res.key)
        if (!second) setWay(res.needSecond.includes('totp') ? 'totp' : res.key ? 'key' : 'recovery')
      }
      if (res.needSecond) setCode('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally { setBusy(false) }
  }

  const hasTotp = !!second?.includes('totp')
  const hasKey = !!second?.includes('webauthn')
  const choose = (next: typeof way) => { setWay(next); setCode(''); setError('') }
  return (
    <form className="pad" onSubmit={submit}>
      <Brand name={state.serverName} />
      <h1>Unlock</h1>
      <label htmlFor="email">Email</label>
      <input id="email" type="email" autoComplete="username" required autoFocus={!email} value={email} onChange={(e) => { setEmail(e.target.value); setRefused(false) }} />
      <label htmlFor="account-password">Account password</label>
      <input id="account-password" type="password" autoComplete="current-password" value={accountPassword} onChange={(e) => setAccountPassword(e.target.value)} />
      <p className="muted small hint-tight">Leave it empty only if your account has none yet.</p>
      <label htmlFor="password">Master password</label>
      <input id="password" type="password" autoComplete="current-password" required autoFocus={!!email} value={password} onChange={(e) => setPassword(e.target.value)} />
      {needKey || (mayNeedKey && way === 'key') ? <>
        <label htmlFor="secret-key">{needKey ? 'Secret key' : 'Secret key, if your account uses one'}</label>
        <input id="secret-key" autoComplete="off" spellCheck={false} placeholder="SK1-XXXX-XXXX-…" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} />
      </> : null}
      {second && way === 'key' ? <>
        <h2 className="step">Two-factor sign-in</h2>
        <p className="muted small">Your security key or passkey answers only to your Vault server, so a Vault tab opens to ask for it.</p>
      </> : null}
      {second && way !== 'key' ? <>
        <label htmlFor="code">{way === 'recovery' ? 'Recovery code' : 'Authenticator code'}</label>
        <input id="code" autoComplete="one-time-code" required inputMode={way === 'recovery' ? 'text' : 'numeric'} autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
      </> : null}
      {second && way === 'recovery' ? (
        <p className="warn">Each recovery code works once, so this uses one up at every unlock.{' '}
          {hasTotp ? 'Your authenticator app does not run out.' : 'Your key does not run out, and neither does an authenticator app, which you can add in Vault under Settings → Security.'}</p>
      ) : null}
      {second ? <div className="ways">
        {hasKey && way !== 'key' ? <button type="button" className="link" onClick={() => choose('key')}>Use my security key or passkey</button> : null}
        {hasTotp && way !== 'totp' ? <button type="button" className="link" onClick={() => choose('totp')}>Use the authenticator app</button> : null}
        {way !== 'recovery' ? <button type="button" className="link" onClick={() => choose('recovery')}>Use a recovery code instead</button> : null}
      </div> : null}
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {refused ? <button type="button" className="link" onClick={() => { void ask({ type: 'forgetSecretKey', email }).then(() => { setRefused(false); setError('') }) }}>I removed it — forget the secret key on this browser</button> : null}
      <button className="primary block" type="submit" disabled={busy || !email || !password}>{second && way === 'key' ? (busy ? 'Opening Vault…' : 'Use my key') : busy ? 'Unlocking…' : 'Unlock'}</button>
      <p className="foot muted small">
        Connected to <code>{state.server}</code> · <button type="button" className="link" onClick={() => { void ask({ type: 'forgetServer' }).then(onDone) }}>Change</button>
      </p>
    </form>
  )
}

function Vault({ state, onLock }: { state: StateReply; onLock: () => void }) {
  const [items, setItems] = useState<ItemSummary[] | null>(null)
  const [matches, setMatches] = useState<string[]>([])
  const [tab, setTab] = useState<Tab>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const timer = useRef<number | undefined>(undefined)

  const flash = (text: string) => { setNote(text); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setNote(''), 5000) }
  const failed = (err: unknown) => {
    if ((err as { locked?: boolean }).locked) { onLock(); return }
    setError(err instanceof Error ? err.message : 'Something went wrong.')
  }

  async function load(sync = false) {
    try {
      const t = await activeTab()
      setTab(t)
      if (sync) await ask({ type: 'sync' })
      const res = await ask({ type: 'items', ...(t ? { pageUrl: t.url } : {}) })
      setItems(res.items); setMatches(res.matches); setNotice(res.notice ?? ''); setError('')
    } catch (err) { failed(err) }
  }
  useEffect(() => { void load() }, [])

  async function copy(item: ItemSummary, field: 'username' | 'password' | 'totp') {
    try {
      const { value } = await ask({ type: 'reveal', id: item.id, field })
      if (!value) return
      await navigator.clipboard.writeText(value)
      flash(field === 'totp' ? 'Code copied' : field === 'password' ? `Password copied. ${STAYS}` : 'Username copied')
    } catch (err) { failed(err) }
  }

  async function fill(item: ItemSummary) {
    if (!tab) return
    try {
      const res = await ask({ type: 'fill', id: item.id, tabId: tab.id })
      if (res.error) setError(res.error)
      else window.close()
    } catch (err) { failed(err) }
  }

  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items])
  const suggested = matches.map((id) => byId.get(id)).filter((i): i is ItemSummary => !!i)
  const q = query.trim().toLowerCase()
  const shown = (items ?? []).filter((i) => !q || [i.name, i.username, i.host, i.subtitle, i.where ?? ''].some((t) => t.toLowerCase().includes(q)))
  let pageHost = ''
  try { pageHost = tab ? new URL(tab.url).hostname : '' } catch { /* not a web page */ }

  if (open) {
    const item = byId.get(open)
    return <Detail id={open} onBack={() => setOpen(null)} onLocked={onLock} {...(item && matches.includes(open) ? { onFill: () => fill(item) } : {})} fillError={error} />
  }

  return (
    <div className="vault">
      <header>
        <Brand name={state.serverName} />
        <div className="actions">
          <button type="button" className="ghost sm" title="Fetch the latest from the server" onClick={() => void load(true)}>Sync</button>
          <button type="button" className="ghost sm" onClick={() => { void ask({ type: 'lock' }).then(onLock) }}>Lock</button>
        </div>
      </header>
      <input className="search" type="search" placeholder="Search your vault" aria-label="Search your vault" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} />
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {note ? <p className="note" role="status">{note}</p> : null}
      {notice ? <p className="warn" role="status">{notice}</p> : null}
      {items === null ? <p className="muted pad">Decrypting…</p> : <>
        {!q && pageHost ? (
          <section aria-label={`For ${pageHost}`}>
            <h2>For {pageHost}</h2>
            {suggested.length ? <ul>{suggested.map((i) => <Row key={i.id} item={i} onOpen={() => { setError(''); setOpen(i.id) }} onFill={() => void fill(i)} onCopy={(f) => void copy(i, f)} />)}</ul>
              : <p className="muted small pad-x">No saved login matches this site.</p>}
          </section>
        ) : null}
        <section aria-label="All items">
          <h2>{q ? `${shown.length} found` : 'All items'}</h2>
          {shown.length ? <ul>{shown.map((i) => <Row key={i.id} item={i} onOpen={() => { setError(''); setOpen(i.id) }} onCopy={(f) => void copy(i, f)} {...(matches.includes(i.id) ? { onFill: () => void fill(i) } : {})} />)}</ul>
            : <p className="muted small pad-x">{q ? 'Nothing matches.' : 'Your vault is empty.'}</p>}
        </section>
      </>}
      <InlineSetting on={state.inline} />
      <PasskeySetting on={state.passkeys} />
      <p className="foot muted small">Signed in as {state.email} · <a href={`${state.server}/app/`} target="_blank" rel="noreferrer">Open Vault</a></p>
    </div>
  )
}

/** A browser clears nothing for an extension whose popup has closed, so the
 *  person is told instead. */
const STAYS = 'It stays on the clipboard until you copy something else.'

/** One item, on a page of its own: every field of its type, so a card, a note
 *  or a Wi-Fi password can be read and copied here too. */
function Detail({ id, onBack, onLocked, onFill, fillError }: { id: string; onBack: () => void; onLocked: () => void; onFill?: () => Promise<void>; fillError: string }) {
  const [item, setItem] = useState<ItemDetail | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const failed = (err: unknown) => {
    if ((err as { locked?: boolean }).locked) { onLocked(); return }
    setError(err instanceof Error ? err.message : 'Something went wrong.')
  }
  useEffect(() => { void ask({ type: 'item', id }).then(setItem).catch(failed) }, [id])

  async function copy(f: DetailField) {
    setError('')
    try {
      const { value } = await ask({ type: 'field', id, ref: f.ref, to: 'copy' })
      await navigator.clipboard.writeText(value)
      setNote(`${f.label} copied.${f.kind === 'secret' || f.kind === 'secretBlock' ? ` ${STAYS}` : ''}`)
    } catch (err) { failed(err) }
  }

  return (
    <div className="vault">
      <header>
        <button type="button" className="ghost sm" autoFocus onClick={onBack}>← Back</button>
        {onFill ? <button type="button" className="primary sm" onClick={() => void onFill()}>Fill</button> : null}
      </header>
      {error || fillError ? <p className="alert" role="alert">{error || fillError}</p> : null}
      {note ? <p className="note" role="status">{note}</p> : null}
      {item ? (
        <article className="item" aria-label={item.name}>
          <h1>{item.name || 'Untitled'}</h1>
          <p className="muted small">{item.type}{item.where ? <> · <span className="where">{item.where}</span></> : null}</p>
          {item.sensitive ? <p className="muted small">Sensitive: the organization&apos;s admins are told when it is opened, shown or copied.</p> : null}
          {item.fields.map((f) => <FieldLine key={f.ref} id={id} field={f} onCopy={() => void copy(f)} onError={failed} />)}
          {item.passkeys.length ? <div className="field"><span className="field-label">{item.passkeys.length === 1 ? 'Passkey' : 'Passkeys'}</span>{item.passkeys.map((p, i) => <div key={i}>{p.user ? `${p.user} · ` : ''}{p.site}</div>)}</div> : null}
          {item.notes ? <div className="field"><span className="field-label">Notes</span><pre>{item.notes}</pre></div> : null}
          {item.attachments ? <p className="muted small">{item.attachments === 1 ? 'One attached file' : `${item.attachments} attached files`}, in Vault itself.</p> : null}
          {!item.fields.length && !item.passkeys.length && !item.notes && !item.attachments ? <p className="muted small">Nothing is filled in.</p> : null}
        </article>
      ) : error ? null : <p className="muted pad">Opening…</p>}
    </div>
  )
}

function FieldLine({ id, field: f, onCopy, onError }: { id: string; field: DetailField; onCopy: () => void; onError: (err: unknown) => void }) {
  const [shown, setShown] = useState<string | null>(null)
  const masked = f.kind === 'secret' || f.kind === 'secretBlock'
  const value = masked ? shown : f.value ?? ''
  const link = f.kind === 'url' ? (/^[a-z]+:/i.test(value ?? '') ? value! : `https://${value}`) : ''
  return (
    <div className="field">
      <span className="field-label">{f.label}</span>
      {f.withheld ? <span className="muted small">Hidden by your organization&apos;s policy</span> : (
        <div className="field-line">
          {f.kind === 'block' || (f.kind === 'secretBlock' && shown !== null) ? <pre>{value}</pre>
            : f.kind === 'code' ? <span className="muted">Copy the current code</span>
            : <span className={masked ? 'mono' : ''}>{masked && shown === null ? '••••••••••••' : value}</span>}
          <span className="row-actions">
            {masked ? <button type="button" className="ghost sm" aria-label={`${shown === null ? 'Show' : 'Hide'} ${f.label}`}
              onClick={() => { if (shown !== null) setShown(null); else void ask({ type: 'field', id, ref: f.ref, to: 'reveal' }).then((r) => setShown(r.value)).catch(onError) }}>{shown === null ? 'Show' : 'Hide'}</button> : null}
            {/^https?:\/\//i.test(link) ? <a className="open" href={link} target="_blank" rel="noopener noreferrer">Open</a> : null}
            <button type="button" className="ghost sm" aria-label={`Copy ${f.label}`} onClick={onCopy}>Copy</button>
          </span>
        </div>
      )}
    </div>
  )
}

/** Inside pages (stage 3): an icon in login fields, generate in sign-up
 *  forms, and save or update after signing in. It needs the optional
 *  all-sites permission, asked for here, when the person turns it on. */
function InlineSetting({ on: initial }: { on: boolean }) {
  const [on, setOn] = useState(initial)
  const [error, setError] = useState('')
  async function toggle(next: boolean) {
    setError('')
    try {
      if (next && !(await chrome.permissions.request({ origins: INLINE_ORIGINS }))) return setError('Without that permission it cannot work inside pages.')
      const res = await ask({ type: 'setInline', on: next })
      if (!res.ok) return setError(res.error)
      setOn(next)
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.') }
  }
  return (
    <section className="setting" aria-label="Inside pages">
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => void toggle(e.target.checked)} />
        <span>Show Vault in login fields and offer to save passwords</span>
      </label>
      <p className="muted small">{on ? 'Works on every site. Turning it off stops it; your browser\'s extension settings can also withdraw the permission.' : 'Asks your browser for access to the sites you visit. Off by default.'}</p>
      {error ? <p className="alert" role="alert">{error}</p> : null}
    </section>
  )
}

/** Passkeys in Vault (decisions/0035): Vault answers sites' passkey requests
 *  and keeps the passkeys in the vault. Same all-sites permission. */
function PasskeySetting({ on: initial }: { on: boolean }) {
  const [on, setOn] = useState(initial)
  const [error, setError] = useState('')
  async function toggle(next: boolean) {
    setError('')
    try {
      if (next && !(await chrome.permissions.request({ origins: INLINE_ORIGINS }))) return setError('Without that permission Vault cannot answer sites\' passkey requests.')
      const res = await ask({ type: 'setPasskeys', on: next })
      if (!res.ok) return setError(res.error)
      setOn(next)
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.') }
  }
  return (
    <section className="setting" aria-label="Passkeys">
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => void toggle(e.target.checked)} />
        <span>Save and use passkeys in Vault</span>
      </label>
      <p className="muted small">{on ? 'When a site offers a passkey, Vault asks to keep it, encrypted, on all your devices. You can always choose another device instead.' : 'Off: sites\' passkey requests go to your browser as usual.'}</p>
      {error ? <p className="alert" role="alert">{error}</p> : null}
    </section>
  )
}

function Row({ item, onOpen, onFill, onCopy }: { item: ItemSummary; onOpen: () => void; onFill?: () => void; onCopy: (field: 'username' | 'password' | 'totp') => void }) {
  return (
    <li className="row" aria-label={item.name}>
      <button type="button" className="row-main" onClick={onOpen} aria-label={`Open ${item.name || 'Untitled'}`}>
        <strong>{item.name || 'Untitled'}</strong>
        <span className="muted small">{item.subtitle}</span>
        {item.where ? <span className="where" title="Shared collection">{item.where}</span> : null}
      </button>
      <div className="row-actions">
        {onFill ? <button type="button" className="primary sm" onClick={onFill}>Fill</button> : null}
        {item.username ? <button type="button" className="ghost sm" onClick={() => onCopy('username')} aria-label={`Copy username for ${item.name}`}>User</button> : null}
        {item.hasPassword && !item.passwordHidden ? <button type="button" className="ghost sm" onClick={() => onCopy('password')} aria-label={`Copy password for ${item.name}`}>Pass</button> : null}
        {item.hasTotp ? <button type="button" className="ghost sm" onClick={() => onCopy('totp')} aria-label={`Copy code for ${item.name}`}>Code</button> : null}
      </div>
    </li>
  )
}

function Brand({ name }: { name?: string | null }) {
  return <div className="brand"><img src="icons/icon-32.png" alt="" width="20" height="20" /><span>{name || 'Vault'}</span></div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
