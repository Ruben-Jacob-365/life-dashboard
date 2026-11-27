import { useEffect, useState, type FormEvent } from 'react'
import { deviceTimezone, getOrCreateSettings, openDatabase, saveSettings, type Database, type Settings } from './database'
import { TasksPage } from './TasksPage'
import { TaskAlerts } from './TaskAlerts'
import { CalendarPage } from './CalendarPage'
import { HabitsPage } from './HabitsPage'
import { AnalyticsPage, DashboardPage } from './InsightsPages'
import { Icon } from './Icon'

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
  const [timezoneError, setTimezoneError] = useState('')
  const [notice, setNotice] = useState('')
  const [newHabit, setNewHabit] = useState(false)

  useEffect(() => {
    let active = true
    let connection: Database | undefined
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('life-dashboard-settings')
    const handleHash = () => setPage(currentPage())
    window.addEventListener('hashchange', handleHash)

    const refreshTimezone = () => {
      try {
        const timezone = deviceTimezone()
        if (active) {
          setTimezoneError('')
          setSettings((current) => current && current.timezone !== timezone ? { ...current, timezone } : current)
        }
      } catch (reason) {
        if (active) setTimezoneError(`Could not detect the device time zone: ${errorMessage(reason)} Dates and times may be out of date.`)
      }
    }
    window.addEventListener('focus', refreshTimezone)
    document.addEventListener('visibilitychange', refreshTimezone)
    const timer = window.setInterval(refreshTimezone, 60_000)

    channel?.addEventListener('message', () => {
      if (connection) {
        getOrCreateSettings(connection).then((value) => {
          const timezone = deviceTimezone()
          if (active) setSettings({ ...value, timezone })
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
      const timezone = deviceTimezone()
      if (active) {
        setDb(opened)
        setSettings({ ...value, timezone })
      } else {
        opened.close()
      }
    }).catch((reason: unknown) => {
      connection?.close()
      if (active) setError(`Could not open workspace: ${errorMessage(reason)}`)
    })

    return () => {
      active = false
      connection?.close()
      channel?.close()
      window.removeEventListener('hashchange', handleHash)
      window.removeEventListener('focus', refreshTimezone)
      document.removeEventListener('visibilitychange', refreshTimezone)
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme
  }, [settings])

  async function updateSettings(next: Settings) {
    if (!db) return
    try {
      const updated = { ...next, timezone: deviceTimezone() }
      await saveSettings(db, updated)
      setSettings(updated)
      setError('')
      setNotice('Settings saved on this device.')
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('life-dashboard-settings')
        channel.postMessage('changed')
        channel.close()
      }
    } catch (reason) {
      setError(`Could not save settings: ${errorMessage(reason)}`)
    }
  }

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
        <div className="content">
          {error && <div role="alert" className="alert error">{error}</div>}
          {timezoneError && <div role="alert" className="alert error">{timezoneError}</div>}
          {notice && <div role="status" className="alert success">{notice}<button className="close" onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
          {db && <TaskAlerts db={db} />}
          {!settings && !error && <p role="status">Opening your local workspace…</p>}
          {settings && (
            page === 'settings' && db
              ? <SettingsPage settings={settings} onSave={updateSettings} />
              : page === 'tasks' && db
              ? <TasksPage db={db} settings={settings} />
              : page === 'events' && db
              ? <CalendarPage db={db} settings={settings} />
              : page === 'habits' && db
              ? <HabitsPage db={db} settings={settings} startCreating={newHabit} onCreateStarted={() => setNewHabit(false)} />
              : page === 'analytics' && db
              ? <AnalyticsPage db={db} settings={settings} />
              : db && <DashboardPage db={db} settings={settings} onNewHabit={() => { setNewHabit(true); window.location.hash = '#habits' }} />
          )}
        </div>
      </main>
    </div>
  )
}

function SettingsPage({ settings, onSave }: { settings: Settings; onSave: (settings: Settings) => Promise<void> }) {
  const [draft, setDraft] = useState(settings)
  const [storageMessage, setStorageMessage] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraft((current) => ({ ...current, theme: settings.theme, weekStartsOn: settings.weekStartsOn }))
  }, [settings.theme, settings.weekStartsOn])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      await onSave(draft)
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
      <h1>Settings</h1>
      <p className="subtitle">A few preferences for your personal space.</p>
      <form className="settings-card" autoComplete="off" onSubmit={submit}>
        <h2>Preferences</h2>
        <p>These settings are stored in this browser on this device.</p>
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
