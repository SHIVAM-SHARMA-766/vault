import { useEffect, useState } from 'react'

const NARROW = '(max-width: 760px)'

/** True below the width where the vault shows one pane at a time, as in the
 *  stylesheet. An open item is then the whole page, and its name the heading. */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(() => matchMedia(NARROW).matches)
  useEffect(() => {
    const m = matchMedia(NARROW)
    const update = () => setPhone(m.matches)
    m.addEventListener('change', update)
    return () => m.removeEventListener('change', update)
  }, [])
  return phone
}
