import { useRef, useState, type ChangeEvent } from 'react'
import type { Backup } from './backup'
import type { Database } from './database'

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

export function BackupSettings({ db, onRestored }: { db: Database; onRestored: () => Promise<void> }) {
  const [backup, setBackup] = useState<Backup>()
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const selection = useRef(0)

  async function download() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { exportBackup } = await import('./backup')
      const value = await exportBackup(db)
      const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `life-dashboard-backup-${value.exportedAt.slice(0, 10)}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setNotice('Backup download started. Keep the file somewhere safe.')
    } catch (reason) {
      setError(`Could not create backup: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    const current = ++selection.current
    setBackup(undefined)
    setFileName('')
    setError('')
    setNotice('')
    if (!file) return
    setBusy(true)
    try {
      const { parseBackup } = await import('./backup')
      const value = parseBackup(await file.text())
      if (current === selection.current) {
        setBackup(value)
        setFileName(file.name)
      }
    } catch (reason) {
      if (current === selection.current) setError(`Could not read backup: ${message(reason)}`)
    } finally {
      if (current === selection.current) setBusy(false)
    }
  }

  async function restore() {
    if (!backup || busy) return
    if (!window.confirm('Replace all data on this device with this backup? Current data will be permanently removed. Export a backup first and close other Life Dashboard tabs and windows. Other open tabs will reload.')) return
    setBusy(true)
    setError('')
    setNotice('')
    let restored = false
    try {
      const { restoreBackup } = await import('./backup')
      await restoreBackup(db, backup)
      restored = true
      setBackup(undefined)
      setFileName('')
      await onRestored()
      setNotice('Backup restored on this device.')
    } catch (reason) {
      setError(restored
        ? `Backup restored, but the app could not refresh. Reload it: ${message(reason)}`
        : `Could not restore backup: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  return <section className="settings-card backup-card">
    <h2>Backup and restore</h2>
    <p>Download all tasks, reminders, habits, history and settings as a JSON file.
      The file is not encrypted and contains private data; store it somewhere safe.</p>
    <button type="button" className="button secondary" onClick={() => void download()} disabled={busy}>Download backup</button>
    <div className="backup-restore">
      <h3>Restore a backup</h3>
      <p>Restoring replaces all current data on this device. Download a current backup first and close other Life Dashboard tabs and windows.</p>
      <label htmlFor="backup-file">Choose a backup file</label>
      <input id="backup-file" type="file" accept=".json,application/json" disabled={busy} onChange={(event) => void chooseFile(event)} />
      {backup && <div className="backup-preview">
        <strong>{fileName}</strong>
        <p>Created {new Date(backup.exportedAt).toLocaleString()} · {backup.data.tasks.filter((item) => !item.deleted).length} tasks · {backup.data.habits.length} habits</p>
        <button type="button" className="button" disabled={busy} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Restore backup'}</button>
      </div>}
    </div>
    {error && <p role="alert" className="validation">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
