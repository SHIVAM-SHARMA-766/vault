// The vault's keyboard shortcuts, listed in the detail pane (where folder and
// vault steps open) rather than in a window over the page. Ctrl/⌘+K and /
// both go to the vault's own search: Enter there opens the first item found,
// Shift+Enter copies its password, and ↓ moves into the list.

import { useEffect, useRef } from 'react'

import { IconX } from '../../ui/icons.js'

export const SHORTCUTS: readonly [string, string][] = [
  ['Ctrl K / ⌘ K / /', 'Search the vault'],
  ['Enter', 'In the search: open the first item found'],
  ['Shift Enter', 'In the search: copy that item’s password'],
  ['↓', 'In the search: move into the list'],
  ['N', 'New item'],
  ['J / K', 'Next / previous item in the list'],
  ['E', 'Edit the open item'],
  ['S', 'Select several items'],
  ['L', 'Lock the vault'],
  ['?', 'These shortcuts'],
  ['Esc', 'Close the editor, then the open item'],
]

export function ShortcutsPane({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLElement>(null)
  // It may open above a form the person has scrolled down.
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }) }, [])
  return (
    <section ref={ref} className="step-form pane-step shortcuts-step" aria-labelledby="ks-title"
             onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="label-row">
        <h2 id="ks-title">Keyboard shortcuts</h2>
        <button type="button" className="icon-btn" autoFocus aria-label="Close the shortcuts" onClick={onClose}><IconX size={16} /></button>
      </div>
      <table className="shortcuts">
        <tbody>{SHORTCUTS.map(([k, d]) => (
          <tr key={k}>
            <td>{k.split(' / ').map((x, i) => <span key={x}>{i ? ' / ' : ''}{x.split(' ').map((y) => <kbd key={y}>{y}</kbd>)}</span>)}</td>
            <td>{d}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="muted small">Single keys do nothing while you are typing in a field.</p>
    </section>
  )
}
