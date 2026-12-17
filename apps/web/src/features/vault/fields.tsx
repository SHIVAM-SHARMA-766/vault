// Showing and editing one field of an entry, by its kind (packages/core's
// item model). Secrets stay masked until revealed; copying a secret clears
// the clipboard after thirty seconds (ui/kit).

import { useEffect, useState } from 'react'

import { totpFromStored } from '@vault/crypto'
import { type FieldSpec, cardBrand, formatCardNumber, isPast } from '@vault/core'

import { IconExternal, IconEye, IconEyeOff } from '../../ui/icons.js'
import { CopyButton, Generator, StrengthMeter } from '../../ui/kit.js'
import { day } from '../../lib/format.js'
import { t } from '../../lib/i18n.js'
import * as prefs from '../../lib/prefs.js'

// ── Display ─────────────────────────────────────────────────────────────────

export function FieldView({ spec, value, entryType }: { spec: FieldSpec; value: string; entryType: string }) {
  if (!value) return null
  switch (spec.kind) {
    case 'secret':
      return <SecretRow label={t(spec.label)} value={value} strength={spec.key === 'password'}
                        display={entryType === 'card' && spec.key === 'number' ? formatCardNumber : undefined}
                        badge={entryType === 'card' && spec.key === 'number' ? cardBrand(value) : null} />
    case 'secretBlock':
      return <SecretBlockRow label={t(spec.label)} value={value} />
    case 'multiline':
      return <BlockRow label={t(spec.label)} value={value} />
    case 'totp':
      return <TotpRow secret={value} />
    case 'url':
      return <UrlRow label={t(spec.label)} value={value} />
    case 'date':
      return <DateRow label={t(spec.label)} value={value} expiry={spec.key === 'expires'} />
    case 'select':
      return <TextRow label={t(spec.label)} value={spec.options?.find(([k]) => k === value)?.[1] ?? value} copy={false} />
    default:
      return <TextRow label={t(spec.label)} value={value} />
  }
}

function DateRow({ label, value, expiry }: { label: string; value: string; expiry: boolean }) {
  const expired = expiry && isPast(value)
  return (
    <div className="field-row">
      <span className="field-label">{label}{expired ? <span className="pill pill-danger field-badge">Expired</span> : null}</span>
      <div className="field-value"><span className="truncate">{day(value)}</span></div>
    </div>
  )
}

export function TextRow({ label, value, copy = true }: { label: string; value: string; copy?: boolean }) {
  return (
    <div className="field-row">
      <span className="field-label">{label}</span>
      <div className="field-value">
        <span className="truncate">{value}</span>
        {copy ? <span className="field-tools"><CopyButton value={value} label={label} /></span> : null}
      </div>
    </div>
  )
}

/** A reveal that hides itself again after the person's chosen time (F4). */
function useReveal(): [boolean, (v: boolean) => void] {
  const [revealed, setRevealed] = useState(false)
  const seconds = prefs.usePrefs().autoHideSeconds
  useEffect(() => {
    if (!revealed || !seconds) return
    const t = setTimeout(() => setRevealed(false), seconds * 1000)
    return () => clearTimeout(t)
  }, [revealed, seconds])
  return [revealed, setRevealed]
}

/** The dots shown for a masked secret: a fixed row, unless the person chose
 *  to see its length (F4). */
export function mask(value: string): string {
  return prefs.get().maskLength === 'actual' ? '•'.repeat(Math.min(value.length, 64)) : '••••••••••••'
}

export function SecretRow({ label, value, strength, display, badge }: {
  label: string; value: string; strength?: boolean; display?: ((v: string) => string) | undefined; badge?: string | null
}) {
  const [revealed, setRevealed] = useReveal()
  return (
    <div className="field-row">
      <span className="field-label">{label}{badge ? <span className="pill field-badge">{badge}</span> : null}</span>
      <div className="field-value">
        <span className="mono truncate">{revealed ? (display ? display(value) : value) : mask(value)}</span>
        <span className="field-tools">
          <button type="button" className="icon-btn" onClick={() => setRevealed(!revealed)}
                  title={revealed ? 'Hide' : 'Reveal'} aria-label={revealed ? `Hide ${label}` : `Reveal ${label}`}>
            {revealed ? <IconEyeOff size={16} /> : <IconEye size={16} />}
          </button>
          <CopyButton value={value} label={label} />
        </span>
      </div>
      {strength ? <StrengthMeter password={value} /> : null}
    </div>
  )
}

function BlockRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="field-row">
      <div className="label-row"><span className="field-label">{label}</span><CopyButton value={value} label={label} /></div>
      <pre className="field-block">{value}</pre>
    </div>
  )
}

function SecretBlockRow({ label, value }: { label: string; value: string }) {
  const [revealed, setRevealed] = useReveal()
  return (
    <div className="field-row">
      <div className="label-row">
        <span className="field-label">{label}</span>
        <span className="field-tools">
          <button type="button" className="icon-btn" onClick={() => setRevealed(!revealed)} aria-label={revealed ? `Hide ${label}` : `Reveal ${label}`}>
            {revealed ? <IconEyeOff size={16} /> : <IconEye size={16} />}
          </button>
          <CopyButton value={value} label={label} />
        </span>
      </div>
      {revealed ? <pre className="field-block mono">{value}</pre> : <p className="muted small">Hidden — {value.split('\n').length} line{value.includes('\n') ? 's' : ''}</p>}
    </div>
  )
}

function UrlRow({ label, value }: { label: string; value: string }) {
  const href = value.includes('://') ? value : `https://${value}`
  const safe = /^https?:\/\//i.test(href) ? href : ''
  return (
    <div className="field-row">
      <span className="field-label">{label}</span>
      <div className="field-value">
        <span className="truncate">{value}</span>
        <span className="field-tools">
          {safe ? (
            <a className="icon-btn" href={safe} target="_blank" rel="noopener noreferrer" title="Open website" aria-label="Open website">
              <IconExternal size={16} />
            </a>
          ) : null}
          <CopyButton value={value} label={label} />
        </span>
      </div>
    </div>
  )
}

function TotpRow({ secret }: { secret: string }) {
  const [code, setCode] = useState<{ code: string; secondsRemaining: number } | null>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const next = await totpFromStored(secret)
        if (alive) setCode(next)
      } catch {
        if (alive) setBad(true)
      }
    }
    void tick()
    const t = setInterval(tick, 1000)
    return () => { alive = false; clearInterval(t) }
  }, [secret])
  return (
    <div className="field-row">
      <span className="field-label">One-time code</span>
      <div className="field-value">
        {bad ? <span className="muted">This key cannot make a code. Edit the item and paste the key or the otpauth:// link again.</span> : code ? (
          <>
            <span className="mono totp">{code.code.slice(0, Math.ceil(code.code.length / 2))} {code.code.slice(Math.ceil(code.code.length / 2))}</span>
            <span className="field-tools">
              <span className={`totp-timer ${code.secondsRemaining <= 5 ? 'totp-low' : ''}`}>{code.secondsRemaining}s</span>
              <CopyButton value={code.code} label="Code" />
            </span>
          </>
        ) : <span className="muted">…</span>}
      </div>
    </div>
  )
}

// ── Editing ─────────────────────────────────────────────────────────────────

export function FieldInput({ spec, value, onChange }: { spec: FieldSpec; value: string; onChange: (v: string) => void }) {
  const id = `f-${spec.key}`
  const [shown, setShown] = useState(false)
  const [gen, setGen] = useState(false)

  if (spec.kind === 'multiline' || spec.kind === 'secretBlock') {
    return (
      <div className="field">
        <label htmlFor={id}>{t(spec.label)}</label>
        <textarea id={id} rows={spec.kind === 'secretBlock' ? 6 : 3} spellCheck={false}
                  className={spec.kind === 'secretBlock' ? 'mono' : ''} placeholder={spec.placeholder}
                  value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    )
  }
  if (spec.kind === 'date') {
    return (
      <div className="field">
        <label htmlFor={id}>{t(spec.label)}</label>
        <input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    )
  }
  if (spec.kind === 'select') {
    return (
      <div className="field">
        <label htmlFor={id}>{t(spec.label)}</label>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {(spec.options ?? []).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
    )
  }
  if (spec.kind === 'secret') {
    return (
      <div className="field">
        <div className="label-row">
          <label htmlFor={id}>{t(spec.label)}</label>
          {spec.generate ? <button type="button" className="link" onClick={() => setGen(!gen)}>{gen ? 'Hide generator' : 'Generate'}</button> : null}
        </div>
        <div className="input-wrap">
          <input id={id} type={shown ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} className="mono"
                 placeholder={spec.placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
          <button type="button" className="input-affix" onClick={() => setShown(!shown)} aria-label={shown ? `Hide ${t(spec.label)}` : `Show ${t(spec.label)}`}>
            {shown ? <IconEyeOff size={16} /> : <IconEye size={16} />}
          </button>
        </div>
        {spec.key === 'password' ? <StrengthMeter password={value} /> : null}
        {gen ? <Generator onUse={(p) => { onChange(p); setShown(true); setGen(false) }} /> : null}
      </div>
    )
  }
  if (spec.kind === 'totp') return <TotpInput id={id} label={t(spec.label)} placeholder={spec.placeholder} value={value} onChange={onChange} />
  return (
    <div className="field">
      <label htmlFor={id}>{t(spec.label)}</label>
      <input id={id} autoComplete="off" spellCheck={false}
             type={spec.kind === 'email' ? 'email' : spec.kind === 'phone' ? 'tel' : 'text'}
             inputMode={spec.kind === 'url' ? 'url' : spec.kind === 'phone' ? 'tel' : spec.kind === 'expiry' ? 'numeric' : undefined}
             maxLength={spec.kind === 'expiry' ? 5 : undefined}
             placeholder={spec.placeholder} value={value}
             onChange={(e) => onChange(spec.kind === 'expiry' ? formatExpiry(e.target.value) : e.target.value)} />
    </div>
  )
}

/** A one-time code key: a Base32 key, or the otpauth:// link from a QR code.
 *  Says at once when it cannot make a code, and shows the first one when it can. */
function TotpInput({ id, label, placeholder, value, onChange }: { id: string; label: string; placeholder?: string | undefined; value: string; onChange: (v: string) => void }) {
  const [check, setCheck] = useState<{ ok: true; code: string } | { ok: false } | null>(null)
  useEffect(() => {
    if (!value.trim()) { setCheck(null); return }
    let alive = true
    totpFromStored(value).then((c) => { if (alive) setCheck({ ok: true, code: c.code }) }, () => { if (alive) setCheck({ ok: false }) })
    return () => { alive = false }
  }, [value])
  const hint = `${id}-hint`
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} autoComplete="off" spellCheck={false} className="mono" placeholder={placeholder} value={value}
             aria-invalid={check?.ok === false} aria-describedby={hint} onChange={(e) => onChange(e.target.value.trim().toLowerCase().startsWith('otpauth:') ? e.target.value.trim() : e.target.value)} />
      <p id={hint} className={check?.ok === false ? 'hint hint-error' : 'hint'}>
        {check === null ? 'The setup key the site shows beside its QR code, or the otpauth:// link inside the QR code.'
          : check.ok ? <>Works: the code now is <span className="mono">{check.code}</span>. Compare it with the site before you turn two-factor on there.</>
          : 'This cannot make a code. Copy the setup key again: letters A–Z and digits 2–7, or a link that starts with otpauth://totp/.'}
      </p>
    </div>
  )
}

function formatExpiry(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 4)
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d
}
