// The vault's home (design refresh): what the right-hand pane shows when no
// item is open. A security score from the health check, the items opened
// lately and the favourites, and the getting-started steps while any are left.
// Everything here is computed in this browser from the decrypted vault.

import { useEffect, useState } from 'react'

import type { Decrypted } from './model.js'
import { GettingStarted } from './GettingStarted.js'
import { IconChevron, IconStar } from '../../ui/icons.js'
import { Monogram } from '../../ui/kit.js'

const RECENT_MAX = 6
const recentKey = (userId: string) => `vault.recent.${userId}`

/** Item ids opened lately, newest first (ids only: they say nothing). */
export function rememberOpened(userId: string, id: string): void {
  try {
    const list = [id, ...readRecent(userId).filter((x) => x !== id)].slice(0, 20)
    localStorage.setItem(recentKey(userId), JSON.stringify(list))
  } catch { /* storage blocked: no recents */ }
}
function readRecent(userId: string): string[] {
  try { const v = JSON.parse(localStorage.getItem(recentKey(userId)) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export function VaultHome({ userId, entries, anyItems = entries.length > 0, place, health, healthOpen = false, sharedCount, onOpen, onNew, onReview, onTwoFactor, onAll, onFavorites, onShortcuts }: {
  userId: string
  entries: Decrypted[]
  /** Whether the account holds anything, in any vault (entries may be one vault's). */
  anyItems?: boolean
  /** The one vault shown, when the person picked one. */
  place?: string | undefined
  health: { checked: number; failing: number; counts?: { twofactor?: number; expired?: number; expiring?: number } }
  /** Password health is open in the list beside: its score is there already (C5). */
  healthOpen?: boolean
  sharedCount: number
  onAll?: () => void
  onFavorites?: () => void
  onOpen: (id: string) => void
  onNew: () => void
  onReview: () => void
  /** Opens the logins that could have a one-time code. */
  onTwoFactor?: () => void
  /** Lists the keyboard shortcuts in this pane (not offered on a phone). */
  onShortcuts?: (() => void) | undefined
}) {
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => { setRecent(readRecent(userId)) }, [userId, entries.length])
  const byId = new Map(entries.map((e) => [e.id, e]))
  const lately = recent.map((id) => byId.get(id)).filter((e): e is Decrypted => !!e && !e.unreadable).slice(0, RECENT_MAX)
  // A favourite already under "Opened lately" is not listed twice (C3).
  const favorites = entries.filter((e) => e.favorite && !e.unreadable && !lately.includes(e)).slice(0, RECENT_MAX)
  const favoriteCount = entries.filter((e) => e.favorite).length
  const score = health.checked ? Math.round((100 * (health.checked - health.failing)) / health.checked) : null
  const grade = score === null ? null : score >= 90 ? 'Excellent' : score >= 75 ? 'Good' : score >= 50 ? 'Fair' : 'Needs work'
  const tone = score === null ? 'none' : score >= 90 ? 'ok' : score >= 75 ? 'good' : score >= 50 ? 'warn' : 'bad'
  const R = 34, C = 2 * Math.PI * R

  return (
    <div className="home">
      {/* The counts are the line under the greeting, each a way into its list
          (C4); an empty vault is filled from the list's own button (C1). */}
      <header className="home-head">
        <div>
          <h2>{greeting()}</h2>
          {entries.length ? (
            <p className="muted home-counts">
              <button type="button" className="link" onClick={onAll}>{entries.length} item{entries.length === 1 ? '' : 's'}</button>
              {' in '}{place ? `“${place}”` : 'your vault'}
              {favoriteCount ? <>{' · '}<button type="button" className="link" onClick={onFavorites}>{favoriteCount} favorite{favoriteCount === 1 ? '' : 's'}</button></> : null}
              {sharedCount ? ` · ${sharedCount} shared with you` : null}
              {'. Encrypted on this device.'}
            </p>
          ) : <p className="muted">{anyItems ? `“${place ?? 'This vault'}” is empty.` : 'Your vault is empty. Add your first item, or import from another password manager.'}</p>}
        </div>
      </header>

      {entries.length && !healthOpen ? <div className="home-grid">
        <section className={`home-card score-card score-${tone}`} aria-labelledby="score-title">
          <svg className="score-ring" viewBox="0 0 84 84" role="img" aria-label={score === null ? 'No passwords checked yet' : `Security score ${score} out of 100`}>
            <circle className="ring-track" cx="42" cy="42" r={R} />
            <circle className="ring-value" cx="42" cy="42" r={R} strokeDasharray={C} strokeDashoffset={score === null ? C : C * (1 - score / 100)} />
            <text x="42" y="47" textAnchor="middle" className="ring-text">{score ?? '–'}</text>
          </svg>
          <div className="score-text">
            <h3 id="score-title">Security score</h3>
            <p className="score-grade">{grade ?? 'Nothing to check yet'}</p>
            <p className="muted small">{score === null ? 'Passwords are checked as you add them.' : health.failing ? `${health.failing} of ${health.checked} passwords need attention.` : `All ${health.checked} passwords are strong, unique and recent.`}</p>
            {health.failing ? <button className="btn btn-secondary btn-sm" onClick={onReview}>Review issues</button> : null}
            {health.counts?.expired || health.counts?.expiring ? (
              <button className="twofactor-nudge expiry-nudge" onClick={onReview}>
                {[health.counts.expired ? `${health.counts.expired} expired` : '', health.counts.expiring ? `${health.counts.expiring} expiring soon` : ''].filter(Boolean).join(' · ')}: cards and documents to renew
                <IconChevron size={13} />
              </button>
            ) : null}
            {health.counts?.twofactor ? (
              <button className="twofactor-nudge" onClick={onTwoFactor}>
                {health.counts.twofactor} login{health.counts.twofactor === 1 ? '' : 's'} could use two-factor codes
                <IconChevron size={13} />
              </button>
            ) : null}
          </div>
        </section>
      </div> : null}

      {lately.length ? <ItemStrip title="Opened lately" items={lately} onOpen={onOpen} /> : null}
      {favorites.length ? <ItemStrip title="Favorites" icon={<IconStar size={14} filled />} items={favorites} onOpen={onOpen} /> : null}

      <GettingStarted userId={userId} hasItems={anyItems} onNew={onNew} compact />
      {onShortcuts ? <p className="home-foot muted small"><button type="button" className="link" onClick={onShortcuts}>Keyboard shortcuts</button> · press <kbd>?</kbd> anywhere in the vault</p> : null}
    </div>
  )
}

function ItemStrip({ title, icon, items, onOpen }: { title: string; icon?: React.ReactNode; items: Decrypted[]; onOpen: (id: string) => void }) {
  return (
    <section className="home-strip" aria-label={title}>
      <h3>{icon}{title}</h3>
      <ul>
        {items.map((e) => (
          <li key={e.id}>
            <button className="tile" onClick={() => onOpen(e.id)}>
              <Monogram name={e.name} url={e.url} />
              <span className="tile-text"><span className="tile-name">{e.name || 'Untitled'}</span><span className="tile-meta">{e.username || hostOf(e.url) || ''}</span></span>
              <IconChevron size={14} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function hostOf(url: string | undefined): string {
  if (!url) return ''
  try { return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '') } catch { return '' }
}

