// Item templates (Preferences): a person's own kinds of item. Each is a name,
// a built-in type to start from and the labelled fields to add; the editor
// offers them beside the built-in types. Saved sealed with the preferences.
// The list sits in Preferences; making or changing one has a page of its own
// (/app/settings/preferences/templates/new, …/templates/<id>).

import { useEffect, useRef, useState } from 'react'

import { type ItemTemplate, type Prefs, TEMPLATES_MAX, TEMPLATE_FIELDS_MAX, typesByGroup } from '@vault/core'

import { IconAlert, IconNote, IconPlus, IconTrash, IconX } from '../../ui/icons.js'
import { Check, ConfirmButton, useToast } from '../../ui/kit.js'
import * as prefs from '../../lib/prefs.js'
import { href, navigate } from '../../lib/router.js'
import type * as session from '../../lib/session.js'

const newId = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`).slice(0, 36)
const blank = (): ItemTemplate => ({ id: newId(), name: '', base: 'note', fields: [{ label: '', hidden: false }] })
const pageOf = (template: string) => href({ name: 'settings', tab: 'preferences', template })

/** The list, in Preferences. */
export function Templates({ p, saving, change }: { p: Prefs; saving: boolean; change: (n: prefs.PrefsChange) => Promise<void> }) {
  return (
    <section className="settings-card" aria-labelledby="p-templates">
      <div className="settings-card-head"><IconNote size={18} /><h2 id="p-templates">Item templates</h2></div>
      <p className="muted small">Your own kinds of item, like "Office laptop" or "Vendor account": a type to start from and the fields to fill in. New item offers them beside the built-in types.</p>

      {p.templates.length ? (
        <ul className="template-list">
          {p.templates.map((t) => (
            <li key={t.id}>
              <span className="template-name">{t.name}</span>
              <span className="muted small">{t.fields.length} field{t.fields.length === 1 ? '' : 's'} · from {labelOf(t.base)}</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={saving} aria-label={`Edit template ${t.name}`} onClick={() => navigate(pageOf(t.id))}>Edit</button>
              <ConfirmButton className="icon-btn icon-danger" ariaLabel={`Delete template ${t.name}`} disabled={saving} label={<IconTrash size={15} />}
                             message={`Delete the template “${t.name}”? Items made from it keep their fields.`} confirm="Yes, delete"
                             onConfirm={() => change((stored) => ({ templates: stored.templates.filter((x) => x.id !== t.id) }))} />
            </li>
          ))}
        </ul>
      ) : null}

      <div className="settings-actions settings-actions-left">
        <button type="button" className="btn btn-secondary" disabled={saving || p.templates.length >= TEMPLATES_MAX} onClick={() => navigate(pageOf('new'))}>
          <IconPlus size={15} />New template
        </button>
        {p.templates.length >= TEMPLATES_MAX ? <span className="hint">That is the most templates there can be ({TEMPLATES_MAX}); delete one to make another.</span> : null}
      </div>
    </section>
  )
}

/** Making or changing one template, on its own page. */
export function TemplatePage({ state, id }: { state: session.Unlocked; id: string }) {
  const toast = useToast()
  const p = prefs.usePrefs()
  const found = id === 'new' ? null : p.templates.find((x) => x.id === id) ?? null
  const [editing, setEditing] = useState<ItemTemplate>(() => found ?? blank())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const back = () => navigate(href({ name: 'settings', tab: 'preferences' }))
  // Opened by its address before the preferences were read: fill in once they are.
  const filled = useRef(!!found || id === 'new')
  useEffect(() => { if (found && !filled.current) { filled.current = true; setEditing(found) } }, [found])

  if (id !== 'new' && !found) {
    return (
      <section className="settings-card">
        <p className="alert alert-warn"><IconAlert size={16} /><span>That template is not here: it may have been deleted on another device.</span></p>
        <div className="settings-actions settings-actions-left"><button type="button" className="btn btn-secondary" onClick={back}>Back to Preferences</button></div>
      </section>
    )
  }

  async function save() {
    const t = { ...editing, name: editing.name.trim(), fields: editing.fields.map((f) => ({ ...f, label: f.label.trim() })).filter((f) => f.label) }
    if (!t.name) return setError('Give the template a name.')
    if (!t.fields.length) return setError('Add at least one field.')
    const labels = t.fields.map((f) => f.label.toLowerCase())
    if (new Set(labels).size !== labels.length) return setError('Two fields have the same label.')
    if (p.templates.some((x) => x.id !== t.id && x.name.toLowerCase() === t.name.toLowerCase())) return setError('A template with that name already exists.')
    if (id === 'new' && p.templates.length >= TEMPLATES_MAX) return setError(`That is the most templates there can be (${TEMPLATES_MAX}).`)
    setBusy(true); setError('')
    try {
      // Made from the newest stored list, so a template added on another device stays.
      await prefs.save(state.vaultKey, (stored) => ({ templates: stored.templates.some((x) => x.id === t.id) ? stored.templates.map((x) => (x.id === t.id ? t : x)) : [...stored.templates, t] }))
      toast(id === 'new' ? `Template “${t.name}” made` : `Template “${t.name}” saved`)
      back()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the template.')
      setBusy(false)
    }
  }

  const setField = (i: number, next: Partial<ItemTemplate['fields'][number]>) =>
    setEditing((e) => ({ ...e, fields: e.fields.map((f, j) => (j === i ? { ...f, ...next } : f)) }))

  return (
    <form className="settings-card template-editor" aria-label={id === 'new' ? 'New template' : `Edit ${found?.name ?? 'template'}`}
          onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="tpl-name">Template name</label>
          <input id="tpl-name" autoFocus maxLength={40} value={editing.name} placeholder="e.g. Office laptop" onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="tpl-base">Starts from</label>
          <select id="tpl-base" value={editing.base} onChange={(e) => setEditing({ ...editing, base: e.target.value })}>
            {typesByGroup().map(({ group, types }) => (
              <optgroup key={group} label={group}>{types.map((ty) => <option key={ty.type} value={ty.type}>{ty.label}</option>)}</optgroup>
            ))}
          </select>
          <p className="hint">The type's own fields come first; yours are added below them.</p>
        </div>
      </div>
      <div className="field">
        <span className="field-label-text">Fields</span>
        <ul className="template-fields">
          {editing.fields.map((f, i) => (
            <li key={i}>
              <input aria-label={`Field ${i + 1} label`} maxLength={40} placeholder="Label, e.g. Serial number" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} />
              <Check checked={f.hidden} onChange={(v) => setField(i, { hidden: v })}>Hidden</Check>
              <button type="button" className="icon-btn" aria-label={`Remove field ${i + 1}`} disabled={editing.fields.length === 1}
                      onClick={() => setEditing({ ...editing, fields: editing.fields.filter((_, j) => j !== i) })}><IconX size={14} /></button>
            </li>
          ))}
        </ul>
        {editing.fields.length < TEMPLATE_FIELDS_MAX ? (
          <button type="button" className="link" onClick={() => setEditing({ ...editing, fields: [...editing.fields, { label: '', hidden: false }] })}><IconPlus size={13} /> Add a field</button>
        ) : <p className="hint">That is the most fields a template can have ({TEMPLATE_FIELDS_MAX}).</p>}
        <p className="hint">A hidden field is masked like a password until it is revealed.</p>
      </div>
      {error ? <p className="alert alert-error" role="alert"><IconAlert size={16} />{error}</p> : null}
      <div className="settings-actions">
        <button type="button" className="btn btn-secondary" onClick={back}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" /> : null}Save template</button>
      </div>
    </form>
  )
}

export function templateTitle(id: string, templates: readonly ItemTemplate[]): string {
  if (id === 'new') return 'New template'
  const t = templates.find((x) => x.id === id)
  return t ? `Edit “${t.name}”` : 'Template'
}

function labelOf(type: string): string {
  for (const g of typesByGroup()) for (const t of g.types) if (t.type === type) return t.label
  return type
}
