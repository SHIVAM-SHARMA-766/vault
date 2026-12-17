// A router small enough to read, for a client with a handful of screens.
//
// It exists for one reason a library would not know about: navigating must
// never reload the page. Keys live only in memory, and a reload locks the
// vault. So every in-app link changes the address with the History API and
// lets the app re-render; nothing here ever assigns location.href.
//
// Addresses are real (/app/settings, /app/admin/users), so reload, back and
// bookmarks behave; Caddy serves the shell for any /app/* path.

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'

export type Route =
  | { name: 'vault' }
  /** `template`: one of the person's item templates, or 'new', on a page of its own under Preferences. */
  /** `vault`: a vault someone left to the person as their trusted contact, read only, under Emergency access. */
  | { name: 'settings'; tab?: string | null; page?: 'new' | null; template?: string | null; vault?: string | null }
  | { name: 'transfer' }
  /** `page: 'new'` is the form's own page: /app/support/new, /app/orgs/new. */
  | { name: 'support'; page?: 'new' | null }
  | { name: 'orgs'; page?: 'new' | null }
  /** The admin console (two workspaces): the server's administration, or one
   *  organization's, by scope. /app/admin/<tab> is the server scope. */
  | { name: 'console'; scope: 'server' | 'org' | null; org?: string | null; section: string | null; item?: string | null }

export function parse(pathname: string): Route {
  const parts = pathname.replace(/^\/app\/?/, '').split('/').filter(Boolean)
  if (parts[0] === 'settings') {
    if (parts[1] === 'preferences' && parts[2] === 'templates' && parts[3]) return { name: 'settings', tab: 'preferences', template: parts[3] }
    if (parts[1] === 'emergency' && parts[2] === 'vault' && parts[3]) return { name: 'settings', tab: 'emergency', vault: parts[3] }
    return { name: 'settings', tab: parts[1] ?? null, page: parts[2] === 'new' ? 'new' : null }
  }
  if (parts[0] === 'import-export') return { name: 'transfer' }
  if (parts[0] === 'support') return { name: 'support', page: parts[1] === 'new' ? 'new' : null }
  if (parts[0] === 'orgs') return { name: 'orgs', page: parts[1] === 'new' ? 'new' : null }
  if (parts[0] === 'admin') return { name: 'console', scope: 'server', section: parts[1] ?? null }
  if (parts[0] === 'console') {
    if (parts[1] === 'server') return { name: 'console', scope: 'server', section: parts[2] ?? null, item: parts[3] ?? null }
    if (parts[1] === 'org' && parts[2]) return { name: 'console', scope: 'org', org: parts[2], section: parts[3] ?? null, item: parts[4] ?? null }
    return { name: 'console', scope: null, section: null }
  }
  return { name: 'vault' }
}

export function href(route: Route): string {
  switch (route.name) {
    case 'vault': return '/app/'
    case 'settings':
      if (route.tab === 'preferences' && route.template) return `/app/settings/preferences/templates/${encodeURIComponent(route.template)}`
      if (route.tab === 'emergency' && route.vault) return `/app/settings/emergency/vault/${encodeURIComponent(route.vault)}`
      return route.tab ? `/app/settings/${route.tab}${route.page ? `/${route.page}` : ''}` : '/app/settings'
    case 'transfer': return '/app/import-export'
    case 'support': return route.page ? `/app/support/${route.page}` : '/app/support'
    case 'orgs': return route.page ? `/app/orgs/${route.page}` : '/app/orgs'
    case 'console':
      if (route.scope === 'server') return route.section ? `/app/console/server/${route.section}${route.item ? `/${route.item}` : ''}` : '/app/console/server'
      if (route.scope === 'org' && route.org) return `/app/console/org/${route.org}${route.section ? `/${route.section}` : ''}${route.section && route.item ? `/${route.item}` : ''}`
      return '/app/console'
  }
}

const EVENT = 'vault:navigate'

/** Set while something typed is not saved yet: asked before this page is left.
 *  It is given the way out, to take if the person says so. */
let guard: ((go: () => void) => void) | null = null
export function setLeaveGuard(g: typeof guard): void { guard = g }

/** While `active`, leaving this page (a link, Back, closing the tab) is
 *  stopped: `onLeave` says why. For work that must not be cut short. */
export function useStay(active: boolean, onLeave: () => void): void {
  const told = useRef(onLeave)
  told.current = onLeave
  useEffect(() => {
    if (!active) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    setLeaveGuard(() => told.current())
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn); setLeaveGuard(null) }
  }, [active])
}

export function navigate(to: string, { replace = false } = {}): void {
  if (to === location.pathname) return
  if (guard && !replace) { guard(() => { guard = null; navigate(to) }); return }
  if (replace) history.replaceState(null, '', to)
  else history.pushState(null, '', to)
  window.dispatchEvent(new Event(EVENT))
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.pathname))
  useEffect(() => {
    let here = location.pathname
    const update = () => { here = location.pathname; setRoute(parse(here)) }
    // The browser's Back has already changed the address: put it back, and ask.
    const popped = () => {
      const to = location.pathname
      if (!guard || to === here) { update(); return }
      history.pushState(null, '', here)
      guard(() => { guard = null; navigate(to) })
    }
    window.addEventListener('popstate', popped)
    window.addEventListener(EVENT, update)
    return () => {
      window.removeEventListener('popstate', popped)
      window.removeEventListener(EVENT, update)
    }
  }, [])
  return route
}

/** An in-app link. Ordinary clicks navigate in place; modified clicks (new
 *  tab, new window) fall through to the browser, which opens a fresh, locked
 *  copy — the correct outcome for a separate tab. */
export function Link({ to, children, className, ...rest }: {
  to: string
  children: ReactNode
  className?: string
  title?: string
  'aria-current'?: 'page' | undefined
  role?: string
}) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(to)
  }
  return <a href={to} className={className} onClick={onClick} {...rest}>{children}</a>
}
