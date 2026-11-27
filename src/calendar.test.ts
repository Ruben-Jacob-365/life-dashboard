import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { afterEach, describe, expect, it } from 'vitest'
import { calendarDates, calendarRange, groupCalendarTasks, pendingCount } from './calendar'
import { openDatabase } from './database'
import { createTask, listTasks, reconcileTasks, updateTask } from './tasks'
import type { TaskDraft } from './task-types'

const now = '2026-03-01T12:00:00Z'
const draft: TaskDraft = {
  title: 'Calendar task', description: '', dueDate: '2026-03-01', dueTime: '', timezone: 'UTC',
  priority: 'medium', status: 'todo', category: '', tags: [], subtasks: [],
}

afterEach(async () => { await deleteDB('life-dashboard') })

describe('task calendar', () => {
  it('builds month and week ranges with the configured week start', () => {
    expect(calendarRange('2026-03-15', 'month', 'monday')).toEqual({ start: '2026-02-23', end: '2026-04-05' })
    expect(calendarRange('2026-03-15', 'month', 'sunday')).toEqual({ start: '2026-03-01', end: '2026-04-11' })
    expect(calendarRange('2026-03-15', 'week', 'monday')).toEqual({ start: '2026-03-09', end: '2026-03-15' })
    expect(calendarRange('2026-03-15', 'day', 'sunday')).toEqual({ start: '2026-03-15', end: '2026-03-15' })
    expect(calendarDates('2026-02-27', 3)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01'])
  })

  it('groups timed tasks by displayed time zone, excludes undated tasks and counts only unfinished work', async () => {
    const db = await openDatabase()
    await createTask(db, { ...draft, title: 'Timed', dueDate: '2026-03-02', dueTime: '00:30', timezone: 'Asia/Kolkata' }, null, now)
    await createTask(db, { ...draft, title: 'Done', status: 'completed' }, null, now)
    await createTask(db, { ...draft, title: 'No date', dueDate: '' }, null, now)
    const groups = groupCalendarTasks(await listTasks(db), 'UTC')
    expect(groups.get('2026-03-01')?.map((task) => task.title)).toEqual(['Timed', 'Done'])
    expect(pendingCount(groups.get('2026-03-01')!)).toBe(1)
    expect(groups.size).toBe(1)
    db.close()
  })

  it('materializes a requested future range without duplicates or losing edits', async () => {
    const db = await openDatabase()
    await createTask(db, draft, 'weekly', now)
    await reconcileTasks(db, now)
    const first = (await listTasks(db))[0]!
    await updateTask(db, first.id, { ...first, title: 'Edited occurrence', status: 'completed' }, now)
    await Promise.all([
      reconcileTasks(db, now, undefined, '2026-08-03'),
      reconcileTasks(db, now, undefined, '2026-08-03'),
    ])
    const tasks = await listTasks(db)
    expect(tasks.some((task) => task.dueDate === '2026-08-02')).toBe(true)
    expect(new Set(tasks.map((task) => task.occurrenceKey)).size).toBe(tasks.length)
    expect(tasks.find((task) => task.id === first.id)).toMatchObject({ title: 'Edited occurrence', status: 'completed' })
    db.close()
  })
})
