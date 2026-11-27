import { useEffect, useState, type FormEvent } from 'react'
import { getOrCreateSettings, isValidTimezone, openDatabase, type Database, type Settings } from './database'
import { displayedDue, isFutureTask } from './task-date'
import { listTasks, saveSettingsWithTasks } from './tasks'
import { TasksPage } from './TasksPage'
import { TaskAlerts } from './TaskAlerts'
import { CalendarPage } from './CalendarPage'
import { Icon } from './Icon'
import type { TaskWithSubtasks } from './task-types'

const pages = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', phase: 6 },
  { id: 'tasks', label: 'Tasks', icon: 'tasks', phase: 2 },
  { id: 'events', label: 'Calendar', icon: 'calendar', phase: 4 },
  { id: 'habits', label: 'Habits', icon: 'habits', phase: 5 },
  { id: 'analytics', label: 'Analytics', icon: 'analytics', phase: 6 },
  { id: 'settings', label: 'Settings', icon: 'settings', phase: 1 },
] as const

type PageId = (typeof pages)[number]['id']

function currentPage(): PageId {
  const hash = window.location.hash.slice(1)
  return pages.find((page) => page.id === hash)?.id ?? 'dashboard'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

export function App() {
  const [page, setPage] = useState<PageId>(currentPage)
  const [db, setDb] = useState<Database>()
  const [settings, setSettings] = useState<Settings>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    let connection: Database | undefined
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('life-dashboard-settings')
    const handleHash = () => setPage(currentPage())
    window.addEventListener('hashchange', handleHash)

    channel?.addEventListener('message', () => {
      if (connection) {
        getOrCreateSettings(connection).then((value) => {
          if (active) setSettings(value)
        }).catch((reason: unknown) => {
          if (active) setError(`Could not refresh settings: ${errorMessage(reason)}`)
        })
      }
    })

    openDatabase(() => {
      if (active) setError('The database needs another tab to close or refresh before it can continue.')
    }).then(async (opened) => {
      connection = opened
      if (!active) {
        opened.close()
        return
      }
      const value = await getOrCreateSettings(opened)
      if (active) {
        setDb(opened)
        setSettings(value)
      } else {
        opened.close()
      }
    }).catch((reason: unknown) => {
      connection?.close()
      if (active) setError(`Could not open local storage: ${errorMessage(reason)}`)
    })

    return () => {
      active = false
      connection?.close()
      channel?.close()
      window.removeEventListener('hashchange', handleHash)
    }
  }, [])

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme
  }, [settings])

  async function updateSettings(next: Settings, mode: 'instant' | 'wall') {
    if (!db) return
    try {
      await saveSettingsWithTasks(db, next, mode)
      setSettings(next)
      setError('')
      setNotice('Settings saved on this device.')
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('life-dashboard-settings')
        channel.postMessage('changed')
        channel.close()
        const tasksChannel = new BroadcastChannel('life-dashboard-tasks')
        tasksChannel.postMessage('changed')
        tasksChannel.close()
      }
    } catch (reason) {
      setError(`Could not save settings: ${errorMessage(reason)}`)
    }
  }

  const selected = pages.find((item) => item.id === page)!
  const date = settings && new Intl.DateTimeFormat(undefined, {
    dateStyle: 'full',
    timeZone: settings.timezone,
  }).format(new Date())

  return (
    <div className="app">
      <aside className="sidebar">
        <a className="brand" href="#dashboard">
          <span className="brand-mark"><Icon name="check" /></span>
          <span><strong>Life Dashboard</strong><small>YOUR SPACE, SIMPLIFIED</small></span>
        </a>
        <div className="nav-heading">MY WORKSPACE</div>
        <nav className="navigation" aria-label="Main navigation">
          {pages.map((item) => (
            <a key={item.id} href={`#${item.id}`} className={page === item.id ? 'nav-link active' : 'nav-link'} aria-current={page === item.id ? 'page' : undefined}>
              <Icon name={item.icon} className="nav-icon" />{item.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-note"><span className="sidebar-note-icon"><Icon name="sparkle" /></span><span>Just for you<small>Stored on this device</small></span></div>
      </aside>

      <main className="main">
        <header className="topbar"><span className="breadcrumb"><span>Workspace</span><Icon name="chevron" />{selected.label}</span><span className="private-label"><span className="status-dot" /> Private workspace</span></header>
        <div className="content">
          {error && <div role="alert" className="alert error">{error}</div>}
          {notice && <div role="status" className="alert success">{notice}<button className="close" onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
          {db && <TaskAlerts db={db} />}
          {!settings && !error && <p role="status">Opening your local workspace…</p>}
          {settings && (
            page === 'settings' && db
              ? <SettingsPage db={db} settings={settings} onSave={updateSettings} />
              : page === 'tasks' && db
              ? <TasksPage db={db} settings={settings} />
              : page === 'events' && db
              ? <CalendarPage db={db} settings={settings} />
              : <section>
                  <div className="eyebrow">{page === 'dashboard' ? date : 'YOUR WORKSPACE'}</div>
                  <h1>{page === 'dashboard' ? 'Welcome back' : selected.label}</h1>
                  <p className="subtitle">{page === 'dashboard' ? 'A little more clarity, one day at a time.' : `Your ${selected.label.toLowerCase()} will live here.`}</p>
                  <div className="welcome-card">
                    <div className="card-icon"><Icon name={selected.icon} /></div>
                    <div>
                      <span className="pill">PHASE {selected.phase}</span>
                      <h2>{page === 'dashboard' ? 'Your dashboard is taking shape' : `${selected.label} is coming soon`}</h2>
                      <p>This section will be built and tested in phase {selected.phase}. There is no sample or placeholder activity data.</p>
                      <a className="text-link" href="#tasks">Go to tasks <span aria-hidden="true">→</span></a>
                    </div>
                  </div>
                  <div className="foundation-note"><strong>A thoughtful foundation.</strong> The app shell, local storage and deployment setup come first. Your personal data features will follow in stages.</div>
                </section>
          )}
        </div>
      </main>
    </div>
  )
}

function SettingsPage({ db, settings, onSave }: { db: Database; settings: Settings; onSave: (settings: Settings, mode: 'instant' | 'wall') => Promise<void> }) {
  const [draft, setDraft] = useState(settings)
  const [validation, setValidation] = useState('')
  const [storageMessage, setStorageMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [timezoneMode, setTimezoneMode] = useState<'' | 'instant' | 'wall'>('')
  const [previewTask, setPreviewTask] = useState<TaskWithSubtasks>()
  const [previewError, setPreviewError] = useState('')

  useEffect(() => {
    setDraft(settings)
    setTimezoneMode('')
  }, [settings])
  useEffect(() => {
    let active = true
    listTasks(db).then((tasks) => {
      if (active) setPreviewTask(tasks.find((task) => task.status !== 'completed' && isFutureTask(task, new Date().toISOString(), settings.timezone)))
    }).catch((reason: unknown) => {
      if (active) setPreviewError(`Could not load time zone preview: ${errorMessage(reason)}`)
    })
    return () => { active = false }
  }, [db, settings])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const timezone = draft.timezone.trim()
    if (!timezone || !isValidTimezone(timezone)) {
      setValidation('Enter a valid IANA time zone, such as Asia/Kolkata.')
      return
    }
    if (timezone !== settings.timezone && !timezoneMode) {
      setValidation('Choose how to handle future tasks when changing time zones.')
      return
    }
    setValidation('')
    setSaving(true)
    try {
      await onSave({ ...draft, timezone }, timezoneMode || 'instant')
    } finally {
      setSaving(false)
    }
  }

  async function requestPersistence() {
    if (!navigator.storage?.persist) {
      setStorageMessage('Persistent storage is not supported by this browser.')
      return
    }
    try {
      const granted = await navigator.storage.persist()
      setStorageMessage(granted
        ? 'Persistent storage was granted. Backups are still important.'
        : 'Persistent storage was not granted; browser data can be removed.')
    } catch (reason) {
      setStorageMessage(`Could not request persistent storage: ${errorMessage(reason)}`)
    }
  }

  return (
    <section>
      <div className="eyebrow">MAKE IT YOURS</div>
      <h1>Settings</h1>
      <p className="subtitle">A few preferences for your personal space.</p>
      <form className="settings-card" onSubmit={submit}>
        <h2>Preferences</h2>
        <p>These settings are stored in this browser on this device.</p>
        <label htmlFor="timezone">Time zone</label>
        <input id="timezone" value={draft.timezone} onChange={(event) => setDraft({ ...draft, timezone: event.target.value })} aria-describedby="timezone-help" />
        <small id="timezone-help">Use an IANA time zone, for example Asia/Kolkata or America/New_York.</small>
        {draft.timezone.trim() !== settings.timezone && isValidTimezone(draft.timezone.trim()) && (
          <fieldset className="timezone-choice">
            <legend>For future tasks, choose what to keep</legend>
            <label><input type="radio" name="timezone-mode" checked={timezoneMode === 'instant'} onChange={() => setTimezoneMode('instant')} /> The same instants (local times may change)</label>
            <label><input type="radio" name="timezone-mode" checked={timezoneMode === 'wall'} onChange={() => setTimezoneMode('wall')} /> The same local dates and times (instants may change)</label>
            {previewError && <p role="alert" className="validation">{previewError}</p>}
            {previewTask ? (() => {
              const oldDue = displayedDue(previewTask, settings.timezone)
              const newDue = timezoneMode === 'instant'
                ? displayedDue(previewTask, draft.timezone.trim())
                : displayedDue({ dueDate: oldDue.date, dueTime: oldDue.time, timezone: draft.timezone.trim() }, draft.timezone.trim())
              return <small>Example: {previewTask.title}: {oldDue.date} {oldDue.time || '(all day)'} in {settings.timezone}
                {timezoneMode && <> → {newDue.date} {newDue.time || '(all day)'} in {draft.timezone.trim()}</>}.</small>
            })() : <small>No future task is available to preview.</small>}
            <small>Past and completed occurrences are preserved. Recurring schedules retain their original zone when keeping instants.</small>
          </fieldset>
        )}
        {validation && <p role="alert" className="validation">{validation}</p>}
        <label htmlFor="theme">Appearance</label>
        <select id="theme" value={draft.theme} onChange={(event) => setDraft({ ...draft, theme: event.target.value as Settings['theme'] })}>
          <option value="light">Light</option><option value="dark">Dark</option>
        </select>
        <label htmlFor="week">Week starts on</label>
        <select id="week" value={draft.weekStartsOn} onChange={(event) => setDraft({ ...draft, weekStartsOn: event.target.value as Settings['weekStartsOn'] })}>
          <option value="monday">Monday</option><option value="sunday">Sunday</option>
        </select>
        <button className="button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save preferences'}</button>
      </form>
      <div className="settings-card storage-card">
        <h2>Browser storage</h2>
        <p>Your data is not synced or encrypted. Clearing browser data may delete it. Export and backup will be added in a later phase.</p>
        <button className="button secondary" onClick={requestPersistence}>Request persistent storage</button>
        {storageMessage && <p role="status">{storageMessage}</p>}
      </div>
    </section>
  )
}
