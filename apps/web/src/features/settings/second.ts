// The second factor for a change in Settings: a code typed in, or, when the
// field is left empty, a passkey or security key asked for by the browser.

import { ApiError, type SecondFactor, type SecondFactorOffer } from '../../lib/api.js'
import { getAssertion } from '../../lib/webauthn.js'

/** Six digits are the authenticator app's; anything else is a recovery code. */
export function typedFactor(text: string): SecondFactor | undefined {
  const typed = text.replace(/\s/g, '')
  if (!typed) return undefined
  return /^\d{6}$/.test(typed) ? { totpCode: typed } : { recoveryCode: text.trim() }
}

export async function withSecondFactor<T>(typed: string, run: (second?: SecondFactor) => Promise<T>): Promise<T> {
  const second = typedFactor(typed)
  try { return await run(second) } catch (err) {
    const offer = err instanceof ApiError && err.code === 'two_factor_required' ? (err.details as SecondFactorOffer | undefined) : undefined
    if (second || !offer?.webauthn) throw err
    return run({ webauthn: await getAssertion(offer.webauthn) })
  }
}

/** What went wrong, in words, for the forms that ask for both. */
export function secondFactorError(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.code === 'invalid_credentials') return 'The master password is wrong.'
  if (err instanceof ApiError && err.code === 'two_factor_required') return 'Enter a code from your authenticator app, or a recovery code.'
  if (err instanceof DOMException) return 'The key did not answer. Try again, or type a code.'
  return err instanceof Error ? err.message : fallback
}
