// The account's preferences on this device: read once per unlock, sealed
// under the vault key on the server (services/api routes/prefs.ts), applied
// to the session, the clipboard and the page theme.
//
// The theme alone is also kept in localStorage, so the sign-in screen opens in
// the right colours before anything is unlocked. It is the one preference
// that says nothing about the vault.

import { useEffect, useState } from 'react'

import { DEFAULT_PREFS, type Prefs, type Theme, normalizePrefs, rememberGenerated } from '@vault/core'
import { sealJson, unsealJson, utf8Encode } from '@vault/crypto'

import { ApiError, api } from './api.js'
import * as session from './session.js'
import { setLanguage } from './i18n.js'

const AAD = utf8Encode('vault.prefs.v1')
const THEME_KEY = 'vault.theme'

let current: Prefs = DEFAULT_PREFS
let generation = 0
const listeners = new Set<(p: Prefs) => void>()

export const get = (): Prefs => current

export function usePrefs(): Prefs {
  const [p, setP] = useState(current)
  useEffect(() => { listeners.add(setP); return () => { listeners.delete(setP) } }, [])
  return p
}

/** Applies a theme to the page. 'system' follows the operating system. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset['theme']
  else root.dataset['theme'] = theme
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, theme)
  } catch { /* storage blocked: the theme still applies until reload */ }
}

/** Before first paint: the theme last chosen on this device. */
export function applyStoredTheme(): void {
  let stored: string | null = null
  try { stored = localStorage.getItem(THEME_KEY) } catch { /* storage blocked */ }
  if (stored === 'light' || stored === 'dark') {
    document.documentElement.dataset['theme'] = stored
    current = { ...current, theme: stored }
  }
  let lang: string | null = null
  try { lang = localStorage.getItem('vault.lang') } catch { /* storage blocked */ }
  if (lang === 'en' || lang === 'hi' || lang === 'es') current = { ...current, language: lang }
}

function apply(p: Prefs): void {
  current = p
  applyTheme(p.theme)
  session.setUserIdle(p.lockMinutes)
  session.setLockOnHide(p.lockOnHide)
  setLanguage(p.language)
  for (const l of listeners) l(p)
}

/** Reads the sealed preferences after an unlock. A missing or unreadable blob
 *  means the defaults, never a failed unlock. */
export async function load(vaultKey: Uint8Array): Promise<void> {
  // A change saved while this was loading is newer than what loads; keep it.
  const at = generation
  try {
    const { blob } = await api.prefs(await session.token())
    if (generation !== at) return
    apply(blob ? normalizePrefs(await unsealJson(vaultKey, blob, AAD)) : { ...DEFAULT_PREFS, theme: current.theme, language: current.language })
  } catch {
    apply(current)
  }
}

/** A change to the preferences: the fields to set, or, for a list such as the
 *  starred shared items, a function of the newest stored copy. */
export type PrefsChange = Partial<Prefs> | ((stored: Prefs) => Partial<Prefs>)

// One save at a time from this tab, in the order asked.
let queue: Promise<void> = Promise.resolve()

/** Changes some preferences, applies them at once, and saves them sealed.
 *  Only the change is saved: the newest stored copy is read first and the
 *  change made to it, so a setting changed on another device since this one
 *  unlocked is kept, not put back to what this device remembered. Should
 *  another device save between the read and the write, the server refuses
 *  it and it is done again from the copy that is newer still. */
export function save(vaultKey: Uint8Array, change: PrefsChange): Promise<void> {
  generation++
  const patch = (p: Prefs) => normalizePrefs({ ...p, ...(typeof change === 'function' ? change(p) : change) })
  apply(patch(current))
  const run = session.finishBeforeLock(queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      // Locking a moment after a change still saves it (session.lock waits).
      const token = await session.tokenFor(vaultKey)
      const { blob, updatedAt } = await api.prefs(token)
      let stored = current
      if (blob) { try { stored = normalizePrefs(await unsealJson(vaultKey, blob, AAD)) } catch { /* unreadable: what this tab has */ } }
      const next = patch(stored)
      try {
        await api.putPrefs(token, await sealJson(vaultKey, next, AAD), blob ? updatedAt ?? '' : '')
        // Locked meanwhile: the lock already put the preferences back.
        if (session.get()?.vaultKey === vaultKey) apply(next)
        return
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409) || attempt >= 2) throw err
      }
    }
  }))
  queue = run.catch(() => {})
  return run
}

/** Keeps a generated password the person used or copied in the sealed
 *  generator history. Best effort: a failed save never blocks the form. */
export function recordGenerated(value: string): void {
  const vaultKey = session.get()?.vaultKey
  if (!vaultKey || !value) return
  void save(vaultKey, (p) => ({ generatorHistory: rememberGenerated(p.generatorHistory, value) })).catch(() => {})
}

/** On lock, the session-bound preferences return to their defaults; the theme
 *  stays, so the sign-in screen does not flash. */
export function reset(): void {
  apply({ ...DEFAULT_PREFS, theme: current.theme, language: current.language })
}
