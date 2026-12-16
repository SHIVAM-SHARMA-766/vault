// Making a share link for one item (D3): choose how long and how many
// views, get a link to send. The key is in the link; the server never sees it.

import { useState } from 'react'

import type { EntryContent } from '@vault/crypto'

import { api } from '../../lib/api.js'
import { leftOut, linkFor, sealShare, toShared } from '../../lib/share.js'
import * as session from '../../lib/session.js'
import { IconAlert } from '../../ui/icons.js'
import { CopyButton } from '../../ui/kit.js'
import { when } from '../../lib/format.js'

const EXPIRY = [[3600, '1 hour'], [86_400, '1 day'], [7 * 86_400, '7 days'], [30 * 86_400, '30 days']] as const
const VIEWS = [[1, 'Once'], [2, '2 times'], [5, '5 times'], [10, '10 times'], [null, 'No limit']] as const

export function ShareLinkForm({ entry, vaultKey, maxDays = 30, onClose }: { entry: EntryContent; vaultKey: Uint8Array; maxDays?: number; onClose: () => void }) {
  const expiry = EXPIRY.filter(([v]) => v <= maxDays * 86_400)
  const [expiresIn, setExpiresIn] = useState<number>(86_400)
  const [maxViews, setMaxViews] = useState<number | null>(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const missing = leftOut(entry)
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const sealed = await sealShare(toShared(entry), vaultKey)
      const res = await api.shares.create(await session.token(), { id: sealed.id, blob: sealed.blob, labelBlob: sealed.labelBlob, expiresIn, maxViews })
      setLink({ url: linkFor(sealed.id, sealed.key), expiresAt: res.expiresAt })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the link.')
    } finally {
      setBusy(false)
    }
  }

  return (
      <form className="step-form share-step" aria-labelledby="sl-title" onSubmit={create}
            onKeyDown={(e) => { if (e.key === 'Escape' && !link && !busy) { e.stopPropagation(); onClose() } }}>
        <h2 id="sl-title">Share “{entry.name || 'Untitled'}” by link</h2>
        {link ? (
          <>
            <p className="muted small">Anyone with this link can open the item, until {when(link.expiresAt)}{maxViews ? `, ${maxViews === 1 ? 'once' : `${maxViews} times`}` : ''}. Send it over a channel you trust.</p>
            <div className="share-link">
              <input readOnly aria-label="Share link" value={link.url} onFocus={(e) => e.currentTarget.select()} className="mono" />
              <CopyButton value={link.url} label="link" />
            </div>
            <p className="muted small">The key is the part after #. Vault never receives it, so it cannot show you this link again — copy it now. You can revoke it in Settings → Security.</p>
            <div className="confirm-actions"><button type="button" className="btn btn-primary btn-sm" onClick={onClose}>Done</button></div>
          </>
        ) : (
          <>
            <p className="muted small">Makes an encrypted copy of this item that opens without an account. Later edits to the item are not in the copy.</p>
            {missing ? <p className="alert alert-warn"><IconAlert size={16} /><span>This item&apos;s {missing} will not be in the copy.</span></p> : null}
            <div className="grid-2">
              <div className="field">
                <label htmlFor="sl-expiry">Expires after</label>
                <select id="sl-expiry" value={expiresIn} onChange={(e) => setExpiresIn(Number(e.target.value))}>
                  {expiry.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="sl-views">Can be opened</label>
                <select id="sl-views" value={maxViews ?? ''} onChange={(e) => setMaxViews(e.target.value === '' ? null : Number(e.target.value))}>
                  {VIEWS.map(([v, l]) => <option key={l} value={v ?? ''}>{l}</option>)}
                </select>
              </div>
            </div>
            {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
            <div className="confirm-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? <span className="spinner" /> : null}Create link</button>
            </div>
          </>
        )}
      </form>
  )
}
