// The one function that runs in the Vault server's own page (/app/extension-key),
// injected when the person unlocks with a security key or passkey. A key
// answers only to the server's own origin, so the page asks for it.
//
// It carries two things and nothing else: the server's challenge in, and the
// key's signed answer out. No password, key or session reaches the page.
//
// Self-contained: it is serialised into the page, so it may not use anything
// declared outside it.

/** The key's answer as JSON; `missing` when the page is not there (a server
 *  from before it), `elsewhere` when the tab is no longer on the server. */
export async function askPage(origin: string, options: string): Promise<{ answer: string } | { problem: 'missing' | 'elsewhere' }> {
  if (location.origin !== origin) return { problem: 'elsewhere' }
  for (let i = 0; !document.querySelector('[data-extension-key="listening"]'); i++) {
    if (i >= 100) return { problem: 'missing' }
    await new Promise((r) => setTimeout(r, 100))
  }
  return new Promise((resolve) => {
    document.addEventListener('vault-extension:answer', (e) => resolve({ answer: String((e as CustomEvent).detail) }), { once: true })
    document.dispatchEvent(new CustomEvent('vault-extension:ask', { detail: options }))
  })
}

/** Tells the page why the extension did not unlock. */
export function tellPage(origin: string, message: string): void {
  if (location.origin === origin) document.dispatchEvent(new CustomEvent('vault-extension:failed', { detail: message }))
}
