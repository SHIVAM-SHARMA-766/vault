// Loading one thing from the server: what came back, why it did not, and a
// way to ask again. A screen must tell "there is none" from "it could not be
// loaded" (product review F1-F3), so a failure keeps `data` null.

import { useCallback, useEffect, useState } from 'react'

import * as session from './session.js'

export function useLoad<T>(load: (token: string) => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  // Another loader may answer once: a Refresh that asks the server to count again.
  const reload = useCallback(async (once: (token: string) => Promise<T> = load) => {
    setError('')
    try {
      setData(await once(await session.token()))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load.')
    }
  }, [load])
  useEffect(() => { void reload() }, [reload])
  return { data, error, reload }
}
