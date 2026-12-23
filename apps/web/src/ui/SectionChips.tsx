// The sections of a page as a strip that scrolls sideways, for widths where the
// sidebar is hidden. The open section is always brought into view: on a phone
// most of the strip is off screen.

import { useEffect, useRef, type RefObject } from 'react'

/** Marks a sideways strip with data-more="l", "r" or "lr" while chips are
 *  hidden past that edge, so the CSS can fade it and a cut-off chip reads as
 *  "scroll for more" (UI/UX plan B2). */
export function useScrollEdges(ref: RefObject<HTMLElement | null>, deps: unknown[] = []) {
  useEffect(() => {
    const box = ref.current
    if (!box) return
    const mark = () => {
      const left = box.scrollLeft > 2
      const right = box.scrollLeft + box.clientWidth < box.scrollWidth - 2
      const more = `${left ? 'l' : ''}${right ? 'r' : ''}`
      if (more) box.dataset.more = more; else delete box.dataset.more
    }
    mark()
    box.addEventListener('scroll', mark, { passive: true })
    window.addEventListener('resize', mark)
    return () => { box.removeEventListener('scroll', mark); window.removeEventListener('resize', mark) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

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
  useScrollEdges(strip, [items.length])
  return (
    <nav ref={strip} className={`filter-chips ${className}`} aria-label={label}>
      {items.map(({ id, label }) => (
        <button key={id} className={`chip ${active === id ? 'chip-active' : ''}`} aria-current={active === id ? 'page' : undefined} onClick={() => onGo(id)}>{label}</button>
      ))}
    </nav>
  )
}
