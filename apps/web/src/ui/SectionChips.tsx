// The sections of a page as a strip that scrolls sideways, for widths where the
// sidebar is hidden. The open section is always brought into view: on a phone
// most of the strip is off screen.

import { useEffect, useRef } from 'react'

export function SectionChips({ items, active, onGo, label, className }: {
  items: { id: string; label: string }[]; active: string; onGo: (id: string) => void; label: string; className: string
}) {
  const strip = useRef<HTMLElement>(null)
  useEffect(() => {
    const reveal = () => {
      const box = strip.current
      const chip = box?.querySelector<HTMLElement>('[aria-current="page"]')
      if (!box || !chip) return
      // Only the strip moves. scrollIntoView could also scroll the page.
      const b = box.getBoundingClientRect()
      const c = chip.getBoundingClientRect()
      box.scrollLeft += c.left + c.width / 2 - (b.left + b.width / 2)
    }
    reveal()
    // The strip appears when a window narrows or a tablet turns.
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [active, items.length])
  return (
    <nav ref={strip} className={`filter-chips ${className}`} aria-label={label}>
      {items.map(({ id, label }) => (
        <button key={id} className={`chip ${active === id ? 'chip-active' : ''}`} aria-current={active === id ? 'page' : undefined} onClick={() => onGo(id)}>{label}</button>
      ))}
    </nav>
  )
}
