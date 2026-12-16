// Import & export. Importing reads another manager's export (or our own
// encrypted one) in this browser, shows what it found, and saves the items
// encrypted. Exporting builds an encrypted file by default; a plain CSV is
// offered too, behind the master password, because leaving must be easy.

import { useMemo, useState } from 'react'

import { ImportError } from '@vault/core'
import { UnsealError } from '@vault/crypto'

import { Link, useStay } from '../../lib/router.js'
import * as session from '../../lib/session.js'
import { IconAlert, IconCheck, IconDownload, IconLock, IconUpload } from '../../ui/icons.js'
import { LoadFailed, Check, PasswordInput, typeInfo, useToast } from '../../ui/kit.js'
import { Shell } from '../../ui/Shell.js'
import { useVault } from '../vault/model.js'
import {
  MAX_IMPORT_BYTES, type Source, checkMasterPassword, csvExport, download, encryptedExport,
  MAX_BACKUP_BYTES, backupSource, openOwnExport, isPersonalBackup, openPersonalBackup, plan, readSource, readable, runImport, targetsFor, today,
} from './transfer.js'

const MIN_EXPORT_PASSWORD = 12

export function Transfer({ state }: { state: session.Unlocked }) {
  const vault = useVault(state.vaultKey)
  return (
    <Shell state={state}>
      <main className="settings">
        <div className="settings-head">
          <ol className="crumbs crumbs-admin" aria-label="Breadcrumb">
            <li><Link to="/app/">Vault</Link></li>
            <li aria-current="page">Import &amp; export</li>
          </ol>
          <h1>Import &amp; export</h1>
          <p className="muted">Files are read and written in this browser. Nothing leaves it unencrypted.</p>
        </div>
        {/* Without the vault an import cannot see duplicates, and an export
            would be an empty file that looks like a backup. */}
        {!vault.loaded ? (vault.error && !vault.loading ? <LoadFailed error={`Your vault could not be loaded, so there is nothing to import into or export yet. ${vault.error}`} onRetry={vault.retry} />
          : <div className="skeletons">{[0, 1].map((i) => <div key={i} className="skeleton" />)}</div>) : <>
          <Import state={state} vault={vault} />
          <EncryptedExport vault={vault} />
          <CsvExport state={state} vault={vault} />
        </>}
      </main>
    </Shell>
  )
}

type Vault = ReturnType<typeof useVault>

type Step =
  | { kind: 'pick' }
  | { kind: 'password'; text: string; name: string; backup: boolean }
  | { kind: 'review'; source: Source; name: string }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'done'; created: number; duplicates: number; tooLarge: string[]; lostFiles: string[] }

/** "Import into": each item back to the vault it was in. */
const AS_THEY_WERE = '*'

function Import({ state, vault }: { state: session.Unlocked; vault: Vault }) {
  const toast = useToast()
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [error, setError] = useState('')
  const [exportPassword, setExportPassword] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [skipDuplicates, setSkipDuplicates] = useState(true)
  const [intoFolder, setIntoFolder] = useState(false)
  // Which vault an import goes into ('' for Personal).
  const [intoVault, setIntoVault] = useState('')
  const folderName = `Imported ${today()}`
  useStay(step.kind === 'running', () => toast('The import is still running. Wait for it to finish.', 'error'))

  const preview = useMemo(() => step.kind === 'review'
    ? { ...plan(step.source.candidates, vault, { skipDuplicates, ...(intoFolder ? { intoFolder: folderName } : {}) }), ...(step.source.attachments ? { attachments: step.source.attachments } : {}) }
    : null, [step, vault.entries, vault.folders, skipDuplicates, intoFolder])

  const byType = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of preview?.entries ?? []) m.set(e.content.type, (m.get(e.content.type) ?? 0) + 1)
    return [...m]
  }, [preview])

  // The vaults the file's items were in. While travelling a new vault would be
  // away at once, so then everything goes into one that is here.
  const theirVaults = useMemo(() => step.kind === 'review' && !vault.travel.on
    ? [...new Set(step.source.candidates.map((c) => c.vault).filter((v): v is string => !!v))] : [], [step, vault.travel.on])
  const newVaults = theirVaults.filter((n) => !vault.vaults.some((v) => v.name.trim().toLowerCase() === n.trim().toLowerCase()))

  function review(source: Source, name: string) {
    setIntoVault(!vault.travel.on && source.candidates.some((c) => c.vault) ? AS_THEY_WERE : '')
    setStep({ kind: 'review', source, name })
  }

  async function pick(file: File | undefined) {
    setError('')
    if (!file) return
    if (file.size > MAX_BACKUP_BYTES) { setError('That file is larger than 160 MB, which is more than any password export or backup should be.'); return }
    try {
      if (file.size > MAX_IMPORT_BYTES && !isPersonalBackup(await file.slice(0, 400).text())) { setError('That file is larger than 5 MB, which is more than any password export should be. Only Vault personal backups may be larger.'); return }
      const text = await file.text()
      const read = readSource(text)
      if ('needsPassword' in read) setStep({ kind: 'password', text, name: file.name, backup: read.needsPassword === 'backup' })
      else if (!read.candidates.length) setError('The file was read, but it holds no items.')
      else review(read, file.name)
    } catch (err) {
      setError(err instanceof ImportError ? err.message : 'The file could not be read.')
    }
  }

  async function unlockExport(e: React.FormEvent) {
    e.preventDefault()
    if (step.kind !== 'password') return
    setError('')
    try {
      const source = step.backup
        ? backupSource(await openPersonalBackup(step.text, exportPassword, useRecovery ? 'recovery' : 'password', session.get()?.email))
        : await openOwnExport(step.text, exportPassword)
      setExportPassword('')
      if (!source.candidates.length) { setError('The file was opened, but it holds no items.'); return }
      review(source, step.name)
    } catch (err) {
      setError(err instanceof UnsealError
        ? step.backup
          ? useRecovery ? 'That recovery key does not open this backup. It needs the recovery key you had when the backup was made.'
            : 'That master password does not open this backup. It needs the master password you had when the backup was made.'
          : 'That export password is wrong, or the file has been changed.'
        : err instanceof Error ? err.message : 'Could not open the file.')
    }
  }

  async function start() {
    if (!preview || step.kind !== 'review') return
    const source = step.source
    const duplicates = preview.duplicates
    setError('')
    setStep({ kind: 'running', done: 0, total: preview.entries.length })
    try {
      const key = intoVault && intoVault !== AS_THEY_WERE ? vault.ring.keyFor(intoVault) : null
      if (intoVault && intoVault !== AS_THEY_WERE && !key) throw new Error('That vault is not open in this browser. Reload and try again.')
      // Only the vaults something goes into: not one whose items are all here already.
      const back = intoVault === AS_THEY_WERE
        ? await targetsFor([...new Set(preview.entries.map((e) => e.vault).filter((v): v is string => !!v))], source.vaults ?? [], vault, state.vaultKey) : null
      const r = await runImport(preview, state.vaultKey, (done, total) => setStep({ kind: 'running', done, total }), {
        target: (name) => (back ? (name ? back.get(name) ?? null : null) : key ? { vaultId: intoVault, key } : null),
        inUse: new Set(vault.entries.flatMap((e) => (e.attachments ?? []).map((a) => a.id))),
      })
      await vault.load()
      setStep({ kind: 'done', created: r.created, duplicates, tooLarge: r.tooLarge, lostFiles: r.lostFiles })
    } catch (err) {
      await vault.load()
      setError(`${err instanceof Error ? err.message : 'The import stopped.'} Items saved before the error are in your vault; importing the file again skips them as duplicates.`)
      setStep({ kind: 'pick' })
    }
  }

  const reset = () => { setStep({ kind: 'pick' }); setError(''); setExportPassword(''); setUseRecovery(false) }

  return (
    <section className="settings-card" aria-labelledby="s-import">
      <div className="settings-card-head"><IconUpload size={18} /><h2 id="s-import">Import</h2></div>

      {step.kind === 'pick' ? (
        <>
          <p className="muted small">
            From Chrome, Edge, Brave, Firefox, Safari, Bitwarden (JSON or CSV), 1Password, LastPass, KeePass, Zoho Vault,
            a Vault encrypted export, or a Vault personal backup. Other CSV files work when their columns have recognizable names.
          </p>
          <label className="file-drop">
            <input type="file" accept=".csv,.json,.txt,text/csv,application/json" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
            <IconUpload size={20} />
            <span><strong>Choose an export file</strong><span className="muted small">CSV or JSON, up to 5 MB. Vault backups may be larger.</span></span>
          </label>
          <p className="hint">After importing, delete the export file: it holds your passwords in plain text.</p>
        </>
      ) : null}

      {step.kind === 'password' ? (
        <form onSubmit={unlockExport}>
          {step.backup ? (
            <p className="muted small">
              <strong>{step.name}</strong> is a Vault personal backup. It opens with the <strong>master password you had
              when it was made</strong> — if you have changed it since, use the old one — or with the recovery key from that time.
              It is opened here, in this browser; items are added to your vault, nothing is replaced.
            </p>
          ) : <p className="muted small"><strong>{step.name}</strong> is a Vault encrypted export. Enter the password it was exported with.</p>}
          {step.backup ? <Check checked={useRecovery} onChange={(v) => { setUseRecovery(v); setExportPassword('') }}>Use the recovery key instead</Check> : null}
          <div className="field">
            <label htmlFor="imp-pw">{step.backup ? (useRecovery ? 'Recovery key' : 'Master password at the time') : 'Export password'}</label>
            <PasswordInput id="imp-pw" autoComplete="off" required autoFocus value={exportPassword} onChange={setExportPassword} />
          </div>
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!exportPassword}>{step.backup ? 'Open backup' : 'Open export'}</button>
          </div>
        </form>
      ) : null}

      {step.kind === 'review' && preview ? (
        <>
          <p className="muted small"><strong>{step.name}</strong> was read as <strong>{step.source.format}</strong>: {step.source.candidates.length} item{step.source.candidates.length === 1 ? '' : 's'}.</p>
          {step.source.warnings.map((w) => <p key={w} className="alert alert-warn"><IconAlert size={16} />{w}</p>)}
          <div className="import-summary">
            {byType.map(([type, n]) => { const t = typeInfo(type as never); return <span key={type} className="badge"><t.Icon size={13} />{n} {n === 1 ? t.label.toLowerCase() : t.plural.toLowerCase()}</span> })}
            {preview.folders.length ? <span className="badge badge-folder">{preview.folders.length} new folder{preview.folders.length === 1 ? '' : 's'}</span> : null}
          </div>
          <Check checked={skipDuplicates} onChange={setSkipDuplicates}>
            Skip items already in the vault (same name, username and website; cards and notes, the same contents){preview.duplicates ? ` — ${preview.duplicates} found` : ''}
          </Check>
          <Check checked={intoFolder} onChange={setIntoFolder}>Put everything in a new folder, “{folderName}”</Check>
          {vault.vaults.length || theirVaults.length ? (
            <div className="field">
              <label htmlFor="tr-vault">Import into</label>
              <select id="tr-vault" value={intoVault} onChange={(e) => setIntoVault(e.target.value)}>
                {theirVaults.length ? <option value={AS_THEY_WERE}>The vaults they were in</option> : null}
                <option value="">Personal</option>
                {vault.vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              {intoVault === AS_THEY_WERE ? <p className="hint">Personal, {theirVaults.join(', ')}.{newVaults.length ? ` ${newVaults.join(', ')} ${newVaults.length === 1 ? 'is' : 'are'} not here yet and will be created if needed.` : ''}</p>
                : theirVaults.length ? <p className="hint">They were in {['Personal', ...theirVaults].join(', ')}; all of them go into this one.</p> : null}
            </div>
          ) : null}
          <div className="settings-actions">
            <button className="btn btn-secondary" onClick={reset}>Cancel</button>
            <button className="btn btn-primary" onClick={() => void start()} disabled={!preview.entries.length}>
              Import {preview.entries.length} item{preview.entries.length === 1 ? '' : 's'}
            </button>
          </div>
        </>
      ) : null}

      {step.kind === 'running' ? (
        <div className="import-progress" role="status" aria-live="polite">
          <p className="muted small">Encrypting and saving… {step.done} of {step.total}</p>
          <div className="progress"><div style={{ width: `${step.total ? Math.round((step.done / step.total) * 100) : 0}%` }} /></div>
        </div>
      ) : null}

      {step.kind === 'done' ? (
        <>
          <p className="alert alert-ok" role="status"><IconCheck size={16} />
            Imported {step.created} item{step.created === 1 ? '' : 's'}{step.duplicates ? `; ${step.duplicates} duplicate${step.duplicates === 1 ? '' : 's'} skipped` : ''}.
          </p>
          {step.tooLarge.length ? <p className="alert alert-warn"><IconAlert size={16} />Too large to store, not imported: {step.tooLarge.join(', ')}</p> : null}
          {step.lostFiles.length ? <p className="alert alert-warn"><IconAlert size={16} /><span>These attached files could not be stored (damaged, missing from the backup, or over your storage limit). Their items were imported without them: {step.lostFiles.join(', ')}</span></p> : null}
          <p className="hint">Now delete the export file you imported from.</p>
          <div className="settings-actions">
            <button className="btn btn-secondary" onClick={reset}>Import another file</button>
            <Link to="/app/" className="btn btn-primary">Go to the vault</Link>
          </div>
        </>
      ) : null}

      {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
    </section>
  )
}

/** What an export leaves out, said before it is made. */
function NotIncluded({ vault, csv = false }: { vault: Vault; csv?: boolean }) {
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  const files = vault.entries.reduce((n, e) => n + (e.attachments?.length ?? 0), 0)
  const passkeys = csv ? vault.entries.reduce((n, e) => n + (e.passkeys?.length ?? 0), 0) : 0
  const unreadable = vault.entries.length - readable(vault.entries).length
  const out = [
    files ? count(files, 'attached file') : '',
    passkeys ? count(passkeys, 'passkey') : '',
    unreadable ? `${count(unreadable, 'item')} that could not be decrypted` : '',
    vault.travel.on ? 'vaults that are away while travel mode is on' : '',
  ].filter(Boolean)
  return (
    <>
      {out.length ? <p className="alert alert-warn"><IconAlert size={16} /><span>Not in this file: {out.join('; ')}.{files ? <> To keep files too, make a <Link to="/app/settings/backups" className="link">backup</Link>.</> : null}</span></p> : null}
      <p className="hint">Items shared with you by an organization or another person are never included.</p>
    </>
  )
}

function EncryptedExport({ vault }: { vault: Vault }) {
  const items = readable(vault.entries).length
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (password.length < MIN_EXPORT_PASSWORD) { setError(`Use at least ${MIN_EXPORT_PASSWORD} characters.`); return }
    if (password !== confirm) { setError('The passwords do not match.'); return }
    setBusy(true)
    try {
      download(`vault-export-${today()}.json`, await encryptedExport(vault.entries, vault.folders, vault.vaults, password), 'application/json')
      setPassword(''); setConfirm('')
      toast('Encrypted export downloaded')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="settings-card" onSubmit={submit} aria-labelledby="s-export">
      <div className="settings-card-head"><IconDownload size={18} /><h2 id="s-export">Encrypted export</h2></div>
      <p className="muted small">
        Every item, folder and vault of yours, encrypted with a password you choose here. Keep the password apart from the
        file: without it the file cannot be opened, by you or anyone else. Import it on any Vault server.
      </p>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="ex-pw">Export password</label>
          <PasswordInput id="ex-pw" autoComplete="new-password" required value={password} onChange={setPassword} />
        </div>
        <div className="field">
          <label htmlFor="ex-confirm">Confirm export password</label>
          <PasswordInput id="ex-confirm" autoComplete="new-password" required value={confirm} onChange={setConfirm} />
        </div>
      </div>
      <NotIncluded vault={vault} />
      {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
      <div className="settings-actions">
        <button className="btn btn-primary" type="submit" disabled={busy || vault.loading || !items || !password || !confirm}>
          {busy ? <><span className="spinner" />Encrypting…</> : `Export ${items} item${items === 1 ? '' : 's'}`}
        </button>
      </div>
    </form>
  )
}

function CsvExport({ state, vault }: { state: session.Unlocked; vault: Vault }) {
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (!(await checkMasterPassword(state, password))) { setError('That master password is wrong.'); return }
      download(`vault-export-${today()}.csv`, csvExport(vault.entries, vault.folders), 'text/csv')
      setPassword(''); setUnderstood(false)
      toast('CSV downloaded. Delete it once you are done with it.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="settings-card" onSubmit={submit} aria-labelledby="s-csv">
      <div className="settings-card-head"><IconLock size={18} /><h2 id="s-csv">Plain CSV export</h2></div>
      <p className="muted small">
        For moving to another password manager. The CSV uses Bitwarden’s layout, which most managers import. Cards,
        identities and other types become secure notes with their fields listed.
      </p>
      <p className="alert alert-warn"><IconAlert size={16} />The file is not encrypted. Anyone who gets it can read every password in it.</p>
      <NotIncluded vault={vault} csv />
      <div className="field">
        <label htmlFor="csv-pw">Master password</label>
        <PasswordInput id="csv-pw" autoComplete="current-password" required value={password} onChange={setPassword} />
      </div>
      <Check checked={understood} onChange={setUnderstood}>I understand this file holds my passwords in plain text</Check>
      {error ? <p className="alert alert-error"><IconAlert size={16} />{error}</p> : null}
      <div className="settings-actions">
        <button className="btn btn-danger" type="submit" disabled={busy || vault.loading || !readable(vault.entries).length || !password || !understood}>
          {busy ? <><span className="spinner" />Checking…</> : 'Download CSV'}
        </button>
      </div>
    </form>
  )
}
