import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from './database'
import { claimTaskAlert, isReminderDue, releaseTaskAlert, updateTaskAlert } from './task-alerts'
import { createTask, editFutureSeries, listTasks, reconcileTasks, updateTask } from './tasks'
import type { TaskDraft } from './task-types'

const now = '2026-03-01T12:00:00Z'
const reminder = { date: '2026-03-01', time: '11:00', timezone: 'UTC' }
const draft: TaskDraft = {
  title: 'Remember', description: '', dueDate: '', dueTime: '', timezone: 'UTC',
  priority: 'medium', status: 'todo', category: '', tags: [], subtasks: [],
}

afterEach(async () => { await deleteDB('life-dashboard') })

describe('task reminders', () => {
  it('persists missed reminders, supports snoozing and dismissing, and only claims one notification', async () => {
    const first = await openDatabase()
    const second = await openDatabase()
    await createTask(first, draft, null, now, reminder)
    const task = (await listTasks(first))[0]!
    expect(isReminderDue(task, now)).toBe(true)
    const claims = await Promise.all([claimTaskAlert(first, task.id, now), claimTaskAlert(second, task.id, now)])
    expect(claims.filter(Boolean)).toHaveLength(1)
    first.close()
    second.close()
    const reopened = await openDatabase()
    expect(isReminderDue((await listTasks(reopened))[0]!, now)).toBe(true)
    await updateTaskAlert(reopened, task.id, 'snooze', now)
    expect(isReminderDue((await listTasks(reopened))[0]!, '2026-03-01T12:09:59Z')).toBe(false)
    expect(isReminderDue((await listTasks(reopened))[0]!, '2026-03-01T12:10:00Z')).toBe(true)
    expect(await claimTaskAlert(reopened, task.id, '2026-03-01T12:10:00Z')).toBeDefined()
    await updateTaskAlert(reopened, task.id, 'dismiss', '2026-03-01T12:10:00Z')
    expect(isReminderDue((await listTasks(reopened))[0]!, '2026-03-02T12:00:00Z')).toBe(false)
    reopened.close()
  })

  it('preserves reminders across normal edits and cancels them on completion', async () => {
    const db = await openDatabase()
    await createTask(db, draft, null, now, reminder)
    const task = (await listTasks(db))[0]!
    await updateTask(db, task.id, { ...task, title: 'Updated' }, now)
    expect((await listTasks(db))[0]!.reminder?.state).toBe('pending')
    await updateTask(db, task.id, { ...task, status: 'completed' }, now)
    const completed = (await listTasks(db))[0]!
    expect(completed.reminder?.state).toBe('dismissed')
    await updateTask(db, task.id, { ...completed, status: 'todo' }, now)
    expect(isReminderDue((await listTasks(db))[0]!, now)).toBe(false)
    db.close()
  })

  it('retries failed notification claims without undoing a later snooze', async () => {
    const db = await openDatabase()
    await createTask(db, draft, null, now, reminder)
    const task = (await listTasks(db))[0]!
    const claim = (await claimTaskAlert(db, task.id, now))!
    await releaseTaskAlert(db, claim)
    const retry = (await claimTaskAlert(db, task.id, now))!
    await updateTaskAlert(db, task.id, 'snooze', now)
    await releaseTaskAlert(db, retry)
    expect((await listTasks(db))[0]!.reminder).toEqual({
      scheduledAt: '2026-03-01T12:10:00Z', state: 'pending', notifiedAt: null,
    })
    db.close()
  })

  it('validates reminder inputs and resolves daylight-saving gaps', async () => {
    const db = await openDatabase()
    await expect(createTask(db, draft, null, now, { ...reminder, time: '' })).rejects.toThrow('valid reminder')
    await createTask(db, draft, null, now, { date: '2026-03-08', time: '02:30', timezone: 'America/New_York' })
    expect((await listTasks(db))[0]!.reminder?.scheduledAt).toBe('2026-03-08T07:30:00Z')
    db.close()
  })

  it('sets reminders only on individual recurring occurrences and preserves them across schedule edits', async () => {
    const db = await openDatabase()
    const recurring = { ...draft, dueDate: '2026-03-02' }
    await expect(createTask(db, recurring, 'weekly', now, reminder)).rejects.toThrow('individual recurring')
    await createTask(db, recurring, 'weekly', now)
    await reconcileTasks(db, now)
    const occurrence = (await listTasks(db))[0]!
    await updateTask(db, occurrence.id, occurrence, now, reminder)
    await editFutureSeries(db, occurrence.rootId!, { ...recurring, dueDate: '2026-03-03' }, 'weekly', now)
    const saved = (await listTasks(db)).find((task) => task.id === occurrence.id)!
    expect(saved.reminder?.scheduledAt).toBe('2026-03-01T11:00:00Z')
    expect((await listTasks(db)).filter((task) => task.reminder)).toHaveLength(1)
    db.close()
  })
})
