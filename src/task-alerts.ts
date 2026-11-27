import { Temporal } from '@js-temporal/polyfill'
import type { Database } from './database'
import type { TaskRecord } from './task-types'

export function isReminderDue(task: TaskRecord, now: string): boolean {
  return !task.deleted && task.status !== 'completed' && task.reminder?.state === 'pending' &&
    Temporal.Instant.compare(task.reminder.scheduledAt, now) <= 0
}

export async function listPendingTaskAlerts(db: Database): Promise<TaskRecord[]> {
  return (await db.getAll('tasks')).filter((task) => !task.deleted && task.status !== 'completed' && task.reminder?.state === 'pending')
}

export async function claimTaskAlert(db: Database, id: string, now: string): Promise<TaskRecord | undefined> {
  const tx = db.transaction('tasks', 'readwrite')
  const task = await tx.store.get(id)
  if (!task || !isReminderDue(task, now) || !task.reminder || task.reminder.notifiedAt) {
    await tx.done
    return undefined
  }
  task.reminder = { ...task.reminder, notifiedAt: now }
  await tx.store.put(task)
  await tx.done
  return task
}

export async function releaseTaskAlert(db: Database, claimed: TaskRecord): Promise<void> {
  const tx = db.transaction('tasks', 'readwrite')
  const task = await tx.store.get(claimed.id)
  if (task?.reminder && claimed.reminder && task.reminder.state === 'pending' &&
    task.reminder.scheduledAt === claimed.reminder.scheduledAt &&
    task.reminder.notifiedAt === claimed.reminder.notifiedAt) {
    task.reminder = { ...task.reminder, notifiedAt: null }
    await tx.store.put(task)
  }
  await tx.done
}

export async function updateTaskAlert(db: Database, id: string, action: 'dismiss' | 'snooze', now: string): Promise<void> {
  const tx = db.transaction('tasks', 'readwrite')
  const task = await tx.store.get(id)
  if (!task || !isReminderDue(task, now) || !task.reminder) {
    await tx.done
    throw new Error('This reminder is no longer due.')
  }
  task.reminder = action === 'dismiss'
    ? { ...task.reminder, state: 'dismissed' }
    : { scheduledAt: Temporal.Instant.from(now).add({ minutes: 10 }).toString(), state: 'pending', notifiedAt: null }
  await tx.store.put(task)
  await tx.done
}

export function broadcastTaskChanges(): void {
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('life-dashboard-tasks')
    channel.postMessage('changed')
    channel.close()
  }
}
