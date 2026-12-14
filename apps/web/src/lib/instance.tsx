// The server's public profile — its name and support contact — read once per
// page load (GET /api/instance) and shared by every screen that shows it.

import { useEffect, useState } from 'react'

import { type Edition, type Features, type Instance, api } from './api.js'
import { IconShield } from '../ui/icons.js'

let cached: Promise<Instance | null> | null = null
/** The profile once loaded, so a screen that mounts later starts with it
 *  instead of a frame without it. */
let resolved: Instance | null = null
let settled = false
const STORE_KEY = 'vault.instance.v1'

/** The profile from the last visit: public data (name, logo, which sign-up
 *  this server offers), shown at once while the current one loads, so the
 *  sign-in page does not change under the reader. */
function remembered(): Instance | null {
  try { const raw = localStorage.getItem(STORE_KEY); return raw ? JSON.parse(raw) as Instance : null } catch { return null }
}
resolved = remembered()

function fetchOnce(): Promise<Instance | null> {
  cached ??= api.instance().then((i) => {
    applyBranding(i)
    resolved = i; settled = true
    try { localStorage.setItem(STORE_KEY, JSON.stringify(i)) } catch { /* no storage */ }
    return i
  }, () => { settled = true; return resolved })
  return cached
}

/** The admin's accent colour (B3), as a data attribute the stylesheet reads. */
export function applyBranding(i: Pick<Instance, 'accent'> | null): void {
  if (i?.accent) document.documentElement.dataset['accent'] = i.accent
  else delete document.documentElement.dataset['accent']
}

/** The server's logo and name where the app shows its brand (B3); the shield
 *  and "Vault" when none is set. */
export function BrandMark({ size = 20 }: { size?: number }) {
  const i = useInstance()
  return (
    <>
      <span className="brand-mark">{i?.logo ? <img className="brand-logo" src={i.logo} alt="" /> : <IconShield size={size} />}</span>
      {i?.name || 'Vault'}
    </>
  )
}

/** Everything on, for a server from before editions (decisions/0030). */
const ALL: Features = { organizations: true, invitations: true, serviceDesk: true, website: true, staffRoles: true, emergencyAccess: true }

/** This server's features, once known. Data loads that depend on a feature
 *  wait for this, so a personal Vault never asks for organizations. */
export async function features(): Promise<Features> { return (await fetchOnce())?.features ?? ALL }

/** The edition and its features, for screens that show or hide things. Until
 *  the instance has loaded, features that need a second person are hidden
 *  rather than flashed. */
export function useEdition(): { edition: Edition; features: Features; loaded: boolean } {
  const i = useInstance()
  if (!i) return { edition: 'hosted', features: { ...ALL, organizations: false, invitations: false, serviceDesk: false, website: false, staffRoles: false, emergencyAccess: false }, loaded: false }
  return { edition: i.edition ?? 'hosted', features: i.features ?? ALL, loaded: true }
}

/** Forget the cached profile, after an admin changes it. */
export function refresh(): void { cached = null }

export function useInstance(): Instance | null {
  return useInstanceState().instance
}

/** The profile and whether the server has answered (or failed to): a screen
 *  whose layout depends on it waits for that instead of redrawing. */
export function useInstanceState(): { instance: Instance | null; settled: boolean } {
  const [v, setV] = useState<{ instance: Instance | null; settled: boolean }>(() => ({ instance: resolved, settled }))
  useEffect(() => {
    let live = true
    void fetchOnce().then((i) => {
      if (!live) return
      setV({ instance: i, settled: true })
      applyTitle()
    })
    return () => { live = false }
  }, [])
  return v
}

/** "Need help? Email support@… · Help page" — nothing when no contact is set. */
export function SupportContact({ className = 'muted small' }: { className?: string }) {
  const i = useInstance()
  if (!i || (!i.supportEmail && !i.supportUrl)) return null
  return (
    <p className={`support-contact ${className}`}>
      Need help?{' '}
      {i.supportEmail ? <a href={`mailto:${i.supportEmail}`}>{i.supportEmail}</a> : null}
      {i.supportEmail && i.supportUrl ? ' · ' : null}
      {i.supportUrl ? <a href={i.supportUrl} target="_blank" rel="noopener noreferrer">Help page</a> : null}
    </p>
  )
}

/** The page being shown, for the browser tab: "Sign in · Acme Vault". The
 *  server's name comes second so tabs of the same server line up. */
let titlePart = ''
function applyTitle(): void {
  const name = resolved?.name || 'Vault'
  document.title = titlePart ? `${titlePart} · ${name}` : name
}
export function usePageTitle(part: string): void {
  useEffect(() => { titlePart = part; applyTitle() }, [part])
}
