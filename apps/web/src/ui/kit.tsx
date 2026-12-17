// Small shared pieces: toasts, copy-to-clipboard, password fields, the
// generator, and the strength meter. Nothing here touches the network.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

import { PASSPHRASE_MAX_WORDS, PASSPHRASE_MIN_WORDS, describeSeconds, generatePassphrase, generatePassword, passphraseBits, passwordStrength } from '@vault/core'
import type { EntryType } from '@vault/crypto'

import {
  IconAlert, IconBank, IconCard, IconCheck, IconCopy, IconEye, IconEyeOff, IconKey,
  IconNote, IconRefresh, IconTerminal, IconUser, IconWifi,
  IconBadge, IconCode, IconDatabase, IconIdCard, IconPassport, IconServer, IconTicket, IconWallet,
} from './icons.js'
import * as prefs from '../lib/prefs.js'
import { usePrefs } from '../lib/prefs.js'

// ── A failed load ─────────────────────────────────────────────────────────

/** Something could not be loaded: why, and a button that asks again. Shown in
 *  place of the thing, so nobody reads a failure as "there is none". */
export function LoadFailed({ error, onRetry }: { error: string; onRetry: () => unknown }) {
  return (
    <div className="alert alert-error load-failed" role="alert">
      <IconAlert size={16} />
      <span>{error}</span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void onRetry()}>Try again</button>
    </div>
  )
}

// ── Toasts ────────────────────────────────────────────────────────────────

interface Toast { id: number; text: string; tone: 'ok' | 'error' }
const ToastContext = createContext<(text: string, tone?: Toast['tone']) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const next = useRef(0)

  const push = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = ++next.current
    setToasts((t) => [...t, { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 2600)
  }, [])

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            {t.tone === 'ok' ? <IconCheck size={16} /> : <IconAlert size={16} />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)

// ── Clipboard ─────────────────────────────────────────────────────────────

/** How long a copied secret stays on the clipboard is a preference (thirty
 *  seconds unless changed). Clearing is best effort: it only works while this
 *  tab is focused, and only if the clipboard still holds what was put there. */
let clearTimer: ReturnType<typeof setTimeout> | null = null

export async function copySecret(value: string): Promise<void> {
  await navigator.clipboard.writeText(value)
  if (clearTimer) clearTimeout(clearTimer)
  const seconds = prefs.get().clipboardSeconds
  if (!seconds) return
  clearTimer = setTimeout(async () => {
    try {
      if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText('')
    } catch {
      // Reading the clipboard needs focus and permission; without them the
      // value stays, which is no worse than not trying.
    }
  }, seconds * 1000)
}

export function CopyButton({ value, label, onCopied }: { value: string | undefined; label: string; onCopied?: () => void }) {
  const toast = useToast()
  const [done, setDone] = useState(false)
  if (!value) return null
  return (
    <button type="button" className="icon-btn" title={`Copy ${label.toLowerCase()}`}
            aria-label={`Copy ${label.toLowerCase()}`}
            onClick={async () => {
              try {
                await copySecret(value)
                onCopied?.()
                setDone(true)
                setTimeout(() => setDone(false), 1200)
                const seconds = prefs.get().clipboardSeconds
                toast(seconds ? `${label} copied — clears in ${describeSeconds(seconds)}` : `${label} copied`)
              } catch {
                toast('The browser refused clipboard access', 'error')
              }
            }}>
      {done ? <IconCheck size={16} /> : <IconCopy size={16} />}
    </button>
  )
}

// ── Password input with reveal ────────────────────────────────────────────

export function PasswordInput(props: {
  id: string
  value: string
  onChange: (v: string) => void
  autoComplete: string
  required?: boolean
  autoFocus?: boolean
  placeholder?: string
}) {
  const [shown, setShown] = useState(false)
  return (
    <div className="input-wrap">
      <input id={props.id} type={shown ? 'text' : 'password'} autoComplete={props.autoComplete}
             required={props.required} autoFocus={props.autoFocus} placeholder={props.placeholder}
             spellCheck={false} className="mono-when-shown"
             value={props.value} onChange={(e) => props.onChange(e.target.value)} />
      <button type="button" className="input-affix" onClick={() => setShown(!shown)}
              aria-label={shown ? 'Hide password' : 'Show password'} title={shown ? 'Hide' : 'Show'}>
        {shown ? <IconEyeOff size={16} /> : <IconEye size={16} />}
      </button>
    </div>
  )
}

// ── Strength ──────────────────────────────────────────────────────────────

/** See packages/core's passwordStrength: an estimate, not a guarantee. */
export const strength = passwordStrength

export function StrengthMeter({ password }: { password: string }) {
  const { score, label } = strength(password)
  return (
    <div className={`strength s-${score}`} aria-live="polite">
      <div className="strength-bars"><span /><span /><span /><span /></div>
      <span className="strength-label">{label || ' '}</span>
    </div>
  )
}

// ── Generator ─────────────────────────────────────────────────────────────

export { generatePassword }

/** The EFF list is 60 KB; it loads the first time someone asks for a passphrase. */
let wordsPromise: Promise<readonly string[]> | null = null
const loadWords = () => (wordsPromise ??= import('@vault/core/words').then((m) => m.WORDS))

export function Generator({ onUse }: { onUse: (password: string) => void }) {
  // Starts from the account's generator defaults (Settings → Preferences).
  const defaults = prefs.get().generator
  const [mode, setMode] = useState(defaults.mode)
  const [length, setLength] = useState(defaults.length)
  const [upper, setUpper] = useState(defaults.upper)
  const [digits, setDigits] = useState(defaults.digits)
  const [symbols, setSymbols] = useState(defaults.symbols)
  const [words, setWords] = useState(defaults.words)
  const [capitalize, setCapitalize] = useState(defaults.capitalize)
  const [digit, setDigit] = useState(defaults.digit)
  const [value, setValue] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const history = usePrefs().generatorHistory

  const regenerate = useCallback(() => {
    if (mode === 'password') { setValue(generatePassword(length, { upper, digits, symbols })); return }
    void loadWords().then((list) => setValue(generatePassphrase(list, { words, separator: defaults.separator, capitalize, digit })))
  }, [mode, length, upper, digits, symbols, words, capitalize, digit, defaults.separator])
  useEffect(regenerate, [regenerate])

  return (
    <div className="generator">
      <div className="segmented generator-mode" role="radiogroup" aria-label="Kind">
        {(['password', 'passphrase'] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'seg-active' : ''} onClick={() => setMode(m)}>
            {m === 'password' ? 'Password' : 'Passphrase'}
          </button>
        ))}
      </div>
      <div className="generator-out">
        <code>{value}</code>
        <CopyButton value={value} label="Password" onCopied={() => prefs.recordGenerated(value)} />
        <button type="button" className="icon-btn" onClick={regenerate} title="Regenerate" aria-label="Regenerate">
          <IconRefresh size={16} />
        </button>
      </div>
      {mode === 'password' ? (
        <div className="generator-opts">
          <label className="range">
            <span>Length <strong>{length}</strong></span>
            <input type="range" min={8} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} />
          </label>
          <Check checked={upper} onChange={setUpper}>A–Z</Check>
          <Check checked={digits} onChange={setDigits}>0–9</Check>
          <Check checked={symbols} onChange={setSymbols}>!@#</Check>
        </div>
      ) : (
        <div className="generator-opts">
          <label className="range">
            <span>Words <strong>{words}</strong> <span className="muted">· about {Math.round(passphraseBits({ words, digit }))} bits</span></span>
            <input type="range" min={PASSPHRASE_MIN_WORDS} max={PASSPHRASE_MAX_WORDS} value={words} onChange={(e) => setWords(Number(e.target.value))} />
          </label>
          <Check checked={capitalize} onChange={setCapitalize}>Capitals</Check>
          <Check checked={digit} onChange={setDigit}>A digit</Check>
        </div>
      )}
      <div className="generator-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { prefs.recordGenerated(value); onUse(value) }}>Use this {mode}</button>
        {history.length ? <button type="button" className="link" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>{showHistory ? 'Hide history' : `History (${history.length})`}</button> : null}
      </div>
      {showHistory ? <GeneratedHistory items={history} onUse={(v) => { prefs.recordGenerated(v); onUse(v) }} /> : null}
    </div>
  )
}

/** Passwords the generator made and the person used or copied, newest first.
 *  Masked until asked for; each can be copied or used again. */
export function GeneratedHistory({ items, onUse }: { items: readonly { value: string; at: string }[]; onUse?: (value: string) => void }) {
  const [shown, setShown] = useState<string | null>(null)
  return (
    <ul className="gen-history" aria-label="Generated passwords">
      {items.map((h) => (
        <li key={h.value + h.at}>
          <code className={shown === h.value ? '' : 'masked'}>{shown === h.value ? h.value : '•'.repeat(Math.min(h.value.length, 16))}</code>
          <span className="muted small" title={new Date(h.at).toLocaleString()}>{formatAgo(h.at)}</span>
          <button type="button" className="icon-btn" aria-label={shown === h.value ? 'Hide' : 'Show'} title={shown === h.value ? 'Hide' : 'Show'} onClick={() => setShown(shown === h.value ? null : h.value)}>
            {shown === h.value ? <IconEyeOff size={15} /> : <IconEye size={15} />}
          </button>
          <CopyButton value={h.value} label="Password" />
          {onUse ? <button type="button" className="link" onClick={() => onUse(h.value)}>Use</button> : null}
        </li>
      ))}
    </ul>
  )
}

function formatAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

export function Check({ checked, onChange, children, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

// ── Entry types ───────────────────────────────────────────────────────────

export const TYPES: { type: EntryType; label: string; plural: string; Icon: (p: { size?: number }) => ReactElement }[] = [
  { type: 'login', label: 'Login', plural: 'Logins', Icon: IconKey },
  { type: 'note', label: 'Secure note', plural: 'Secure notes', Icon: IconNote },
  { type: 'card', label: 'Card', plural: 'Cards', Icon: IconCard },
  { type: 'identity', label: 'Identity', plural: 'Identities', Icon: IconUser },
  { type: 'bankAccount', label: 'Bank account', plural: 'Bank accounts', Icon: IconBank },
  { type: 'sshKey', label: 'SSH key', plural: 'SSH keys', Icon: IconTerminal },
  { type: 'wifi', label: 'Wi-Fi', plural: 'Wi-Fi', Icon: IconWifi },
  { type: 'apiCredential', label: 'API credential', plural: 'API credentials', Icon: IconCode },
  { type: 'database', label: 'Database', plural: 'Databases', Icon: IconDatabase },
  { type: 'server', label: 'Server', plural: 'Servers', Icon: IconServer },
  { type: 'softwareLicense', label: 'Software licence', plural: 'Software licences', Icon: IconBadge },
  { type: 'passport', label: 'Passport', plural: 'Passports', Icon: IconPassport },
  { type: 'driverLicense', label: 'Driving licence', plural: 'Driving licences', Icon: IconIdCard },
  { type: 'membership', label: 'Membership', plural: 'Memberships', Icon: IconTicket },
  { type: 'cryptoWallet', label: 'Crypto wallet', plural: 'Crypto wallets', Icon: IconWallet },
]

export const typeInfo = (t: EntryType) => TYPES.find((x) => x.type === t) ?? TYPES[0]!

/** The host an icon is asked for: a real domain, without "www.", or null
 *  (an address, localhost, no URL). */
export function iconHost(url: string | undefined): string | null {
  if (!url) return null
  let host: string
  try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase() } catch { return null }
  host = host.replace(/^www\./, '')
  if (!/^(?=.{3,253}$)(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(host)) return null
  return host
}

const failedIcons = new Set<string>()

/** The item's website icon, from this Vault server (routes/icons.ts: by host
 *  name, no sign-in sent), on a tile; a coloured initial when there is no
 *  icon, it fails to load, or the person turned icons off in Preferences. */
export function Monogram({ name, url, size = 'md' }: { name: string; url?: string | undefined; size?: 'md' | 'lg' | 'sm' }) {
  const { siteIcons } = usePrefs()
  const host = siteIcons ? iconHost(url) : null
  const [broken, setBroken] = useState(() => host !== null && failedIcons.has(host))
  const [loaded, setLoaded] = useState(false)
  const letter = (name.trim()[0] ?? '?').toUpperCase()
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  // The initial shows at once; the site's icon covers it once it has loaded,
  // so a slow or missing icon never leaves an empty tile.
  return (
    <span className={`monogram monogram-${size} av-${h % 8} ${host && !broken && loaded ? 'monogram-icon' : ''}`} aria-hidden="true">
      {host && !broken && loaded ? null : letter}
      {host && !broken ? (
        <img src={`/api/icons/${host}`} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
             className={loaded ? '' : 'monogram-pending'}
             onLoad={() => setLoaded(true)} onError={() => { failedIcons.add(host); setBroken(true) }} />
      ) : null}
    </span>
  )
}

/** A button whose action is confirmed where it stands, not in a browser
 *  pop-up: pressed once, it is replaced by the question, Cancel and the
 *  action in words ("Yes, remove"). Escape or Cancel puts the button back. */
export function ConfirmButton({ label, message, confirm, onConfirm, className = 'btn btn-secondary btn-sm', danger = true, disabled = false, ariaLabel }: {
  label: ReactNode
  message: string
  /** The words on the confirming button, e.g. "Yes, remove Bob". */
  confirm: string
  onConfirm: () => void | Promise<unknown>
  className?: string
  danger?: boolean
  disabled?: boolean
  ariaLabel?: string
}) {
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!asking) return <button type="button" className={className} disabled={disabled} aria-label={ariaLabel} onClick={() => setAsking(true)}>{label}</button>
  return (
    <span className={danger ? 'inline-confirm' : 'inline-confirm inline-confirm-plain'} role="group" aria-label={message} onKeyDown={(e) => { if (e.key === 'Escape') setAsking(false) }}>
      <span className="inline-confirm-text">{message}</span>
      <span className="inline-confirm-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAsking(false)}>Cancel</button>
        <button type="button" autoFocus className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}
                onClick={async () => { setBusy(true); try { await onConfirm() } catch (err) { toast(err instanceof Error ? err.message : 'That did not work. Try again.', 'error') } finally { setBusy(false); setAsking(false) } }}>
          {busy ? <span className="spinner" /> : null}{confirm}
        </button>
      </span>
    </span>
  )
}
