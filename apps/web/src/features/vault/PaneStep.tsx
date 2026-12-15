// Naming or deleting a folder or a vault: a step in the detail pane, where
// items are read and edited, so the list beside it stays in view. On a phone
// the pane is the whole screen.

import { type ReactNode, useEffect, useRef, useState } from 'react'

import { IconAlert } from '../../ui/icons.js'

function Step({ title, children, onCancel, onSubmit, submit, danger = false, ready = true }: {
  title: string
  children?: ReactNode
  onCancel: () => void
  onSubmit: () => Promise<void>
  submit: string
  danger?: boolean
  ready?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ref = useRef<HTMLFormElement>(null)
  // It may open above a form the person has scrolled down.
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }) }, [])
  return (
    <form ref={ref} className={`step-form pane-step ${danger ? 'step-danger' : ''}`} aria-labelledby="ps-title"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true); setError('')
            try { await onSubmit() } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); setBusy(false) }
          }}>
      <h2 id="ps-title">{title}</h2>
      {children}
      {error ? <p className="alert alert-error" role="alert"><IconAlert size={16} />{error}</p> : null}
      <div className="confirm-actions">
        <button type="button" className="btn btn-secondary btn-sm" autoFocus={danger} onClick={onCancel}>Cancel</button>
        <button type="submit" className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !ready}>{busy ? <span className="spinner" /> : null}{submit}</button>
      </div>
    </form>
  )
}

export function NameStep({ title, label = 'Folder name', initial = '', parentPath, onCancel, onSave }: {
  title: string
  label?: string
  initial?: string
  parentPath?: string
  onCancel: () => void
  onSave: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(initial)
  return (
    <Step title={title} submit="Save" ready={!!name.trim()} onCancel={onCancel} onSubmit={() => onSave(name.trim())}>
      {parentPath ? <p className="muted small">Inside <strong>{parentPath}</strong></p> : null}
      <label htmlFor="fd-name" className="field-label">{label}</label>
      <input id="fd-name" autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
    </Step>
  )
}

export function DeleteStep({ title, submit, children, onCancel, onDelete }: {
  title: string; submit: string; children: ReactNode; onCancel: () => void; onDelete: () => Promise<void>
}) {
  return <Step danger title={title} submit={submit} onCancel={onCancel} onSubmit={onDelete}><p className="muted small">{children}</p></Step>
}
