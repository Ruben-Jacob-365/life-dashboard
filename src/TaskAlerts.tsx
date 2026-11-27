import { useCallback, useEffect, useState } from 'react'
import type { Database } from './database'
import { broadcastTaskChanges, claimTaskAlert, isReminderDue, listPendingTaskAlerts, releaseTaskAlert, updateTaskAlert } from './task-alerts'
import type { TaskRecord } from './task-types'

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

function notificationPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' || !window.isSecureContext ? 'unsupported' : Notification.permission
}

async function showNotification(title: string): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
  if (registration?.active) await registration.showNotification('Task reminder', { body: title, icon: `${import.meta.env.BASE_URL}icon-192.png` })
  else new Notification('Task reminder', { body: title })
}

export function TaskAlerts({ db }: { db: Database }) {
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [permission, setPermission] = useState(notificationPermission)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    const now = new Date().toISOString()
    const items = await listPendingTaskAlerts(db)
    setTasks(items)
    const currentPermission = notificationPermission()
    setPermission(currentPermission)
    if (currentPermission === 'granted') {
      for (const task of items.filter((item) => isReminderDue(item, now) && !item.reminder?.notifiedAt)) {
        const claimed = await claimTaskAlert(db, task.id, now)
        if (claimed) {
          try {
            await showNotification(claimed.title)
          } catch (reason) {
            try {
              await releaseTaskAlert(db, claimed)
              setError(`Could not show a browser notification: ${message(reason)}. The reminder remains below and will be retried while the app is open.`)
            } catch (releaseError) {
              setError(`Could not show a browser notification or reset its claim: ${message(reason)}; ${message(releaseError)}. The reminder remains below.`)
            }
          }
        }
      }
    }
  }, [db])

  useEffect(() => {
    const reload = () => { void refresh().catch((reason: unknown) => setError(`Could not load task reminders: ${message(reason)}`)) }
    reload()
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('life-dashboard-tasks')
    channel?.addEventListener('message', reload)
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    const timer = window.setInterval(reload, 15_000)
    return () => {
      channel?.close()
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
      window.clearInterval(timer)
    }
  }, [refresh])

  async function enableNotifications() {
    try {
      setPermission(await Notification.requestPermission())
      await refresh()
    } catch (reason) {
      setError(`Could not enable notifications: ${message(reason)}`)
    }
  }

  async function act(id: string, action: 'dismiss' | 'snooze') {
    setBusy(true)
    try {
      await updateTaskAlert(db, id, action, new Date().toISOString())
      await refresh()
      broadcastTaskChanges()
      setError('')
    } catch (reason) {
      setError(`Could not update reminder: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  const now = new Date().toISOString()
  const due = tasks.filter((task) => isReminderDue(task, now))
  if (!tasks.length && !error) return null
  return <section className="task-alerts" aria-label="Task reminders">
    {error && <p role="alert">{error}</p>}
    {tasks.length > 0 && permission !== 'granted' && <p>
      {permission === 'default' ? <>Browser notifications are off. <button type="button" onClick={() => void enableNotifications()}>Enable notifications</button></>
        : permission === 'denied' ? 'Browser notifications are blocked. You can change this in your browser settings.'
        : 'Browser notifications require a supported browser and HTTPS or localhost.'}
    </p>}
    {due.length > 0 && <div role="status"><strong>Task reminders</strong>
      {due.map((task) => <div className="task-alert-row" key={task.id}>
        <span>{task.title}</span>
        <button type="button" disabled={busy} onClick={() => void act(task.id, 'snooze')}>Snooze 10 min</button>
        <button type="button" disabled={busy} onClick={() => void act(task.id, 'dismiss')}>Dismiss</button>
      </div>)}
    </div>}
  </section>
}
