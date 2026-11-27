import 'fake-indexeddb/auto'
import { deleteDB, openDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getOrCreateSettings, openDatabase } from './database'
import { displayedDue, dueInstant, formatDueDate, isFutureTask, isOverdue, nextOccurrence } from './task-date'
import { createTask, deleteTask, editFutureSeries, listTasks, reconcileTasks, saveSettingsWithTasks, updateTask } from './tasks'
import { sortAndFilter } from './TasksPage'
import { taskDraftForSave } from './TaskEditor'
import type { TaskDraft } from './task-types'

const now = '2026-03-01T12:00:00Z'

function draft(overrides: Partial<TaskDraft> = {}): TaskDraft {
  return {
    title: 'Review', description: '', dueDate: '2026-03-01', dueTime: '', timezone: 'UTC',
    priority: 'medium', status: 'todo', category: '', tags: [],
    subtasks: [{ id: crypto.randomUUID(), title: 'Read', completed: false }],
    ...overrides,
  }
}

afterEach(async () => {
  await deleteDB('life-dashboard')
})

describe('readable due dates', () => {
  it('uses the configured time zone for relative dates and formats ordinal days', () => {
    const instant = '2026-11-27T20:00:00Z'
    expect(formatDueDate('2026-11-28', 'Asia/Kolkata', instant)).toBe('Today')
    expect(formatDueDate('2026-11-29', 'Asia/Kolkata', instant)).toBe('Tomorrow')
    expect(formatDueDate('2026-11-27', 'Asia/Kolkata', instant)).toBe('Yesterday')
    expect(formatDueDate('2026-11-30', 'Asia/Kolkata', instant)).toBe('Nov 30th')
    expect(formatDueDate('2026-12-01', 'Asia/Kolkata', instant)).toBe('Dec 1st')
    expect(formatDueDate('2026-12-12', 'Asia/Kolkata', instant)).toBe('Dec 12th')
    expect(formatDueDate('2027-01-03', 'Asia/Kolkata', instant)).toBe('Jan 3rd, 2027')
  })

  it('uses the displayed date when a timed task crosses a time-zone boundary', () => {
    const due = displayedDue({ dueDate: '2026-11-28', dueTime: '00:30', timezone: 'Asia/Kolkata' }, 'UTC')
    expect(formatDueDate(due.date, 'UTC', '2026-11-27T12:00:00Z')).toBe('Today')
    expect(due.time).toBe('19:00')
  })
})

describe('task persistence and recurrence', () => {
  it('preserves an unchanged task instant when editing across a repeated local time', async () => {
    const db = await openDatabase()
    try {
      await createTask(db, draft({ dueDate: '2026-11-01', dueTime: '06:30', timezone: 'UTC' }), null, now)
      const task = (await listTasks(db))[0]!
      const shown = displayedDue(task, 'America/New_York')
      expect(shown).toEqual({ date: '2026-11-01', time: '01:30' })
      const editorDraft = { ...task, dueDate: shown.date, dueTime: shown.time, timezone: 'America/New_York', title: 'Updated' }
      await updateTask(db, task.id, taskDraftForSave({ kind: 'task', task }, editorDraft, shown), now)
      expect(dueInstant((await listTasks(db))[0]!).toString()).toBe('2026-11-01T06:30:00Z')
      const changed = taskDraftForSave({ kind: 'task', task }, { ...editorDraft, dueTime: '02:30' }, shown)
      expect(changed.timezone).toBe('America/New_York')
      expect(changed.dueTime).toBe('02:30')
    } finally {
      db.close()
    }
  })

  it('filters active and completed tasks by normalized tag alongside date filters', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ title: 'Work today', tags: [' Work '] }), null, now)
    await createTask(db, draft({ title: 'Work completed', status: 'completed', tags: ['work'] }), null, now)
    await createTask(db, draft({ title: 'Work later', dueDate: '2026-03-02', tags: ['WORK'] }), null, now)
    await createTask(db, draft({ title: 'Other', tags: ['home'] }), null, now)
    const tasks = await listTasks(db)
    expect(sortAndFilter(tasks, 'all', 'due', 'UTC', now, 'work').map((task) => task.title).sort())
      .toEqual(['Work completed', 'Work later', 'Work today'])
    expect(sortAndFilter(tasks, 'today', 'due', 'UTC', now, 'work').map((task) => task.title).sort())
      .toEqual(['Work completed', 'Work today'])
    expect(sortAndFilter(tasks, 'upcoming', 'due', 'UTC', now, 'work').map((task) => task.title).sort())
      .toEqual(['Work later', 'Work today'])
    expect(sortAndFilter(tasks, 'all', 'due', 'UTC', now, 'missing')).toHaveLength(0)
    db.close()
  })

  it('preserves legacy category data when editing and completing a tagged task', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ category: 'Legacy', tags: ['Work'] }), null, now)
    const task = (await listTasks(db))[0]!
    await updateTask(db, task.id, { ...task, title: 'Updated', status: 'completed' }, now)
    const updated = (await listTasks(db))[0]!
    expect(updated.category).toBe('Legacy')
    expect(updated.categoryId).toBe('legacy')
    expect(updated.tags).toEqual(['Work'])
    db.close()
  })

  it('stores undated tasks without treating them as overdue or scheduled', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ title: 'Undated', dueDate: '' }), null, now)
    await createTask(db, draft({ title: 'Dated', dueDate: '2026-03-02' }), null, now)
    db.close()
    const reopened = await openDatabase()
    const tasks = await listTasks(reopened)
    const undated = tasks.find((task) => task.title === 'Undated')!
    expect(undated.dueDate).toBe('')
    expect(isOverdue(undated, 'UTC', now)).toBe(false)
    expect(isFutureTask(undated, now, 'UTC')).toBe(false)
    expect(sortAndFilter(tasks, 'all', 'due', 'UTC', now).map((task) => task.title)).toEqual(['Dated', 'Undated'])
    expect(sortAndFilter(tasks, 'upcoming', 'due', 'UTC', now).map((task) => task.title)).toEqual(['Dated'])
    reopened.close()
  })

  it('requires a date for timed and recurring tasks', async () => {
    const db = await openDatabase()
    await expect(createTask(db, draft({ dueDate: '', dueTime: '09:00' }), null, now)).rejects.toThrow('due date')
    await expect(createTask(db, draft({ dueDate: '' }), 'daily', now)).rejects.toThrow('due date')
    expect(await listTasks(db)).toHaveLength(0)
    db.close()
  })

  it('migrates existing version 1 settings without losing them', async () => {
    const old = await openDB('life-dashboard', 1, {
      upgrade(db) { db.createObjectStore('settings', { keyPath: 'id' }) },
    })

    await old.put('settings', { id: 'settings', timezone: 'Asia/Kolkata', theme: 'dark', weekStartsOn: 'monday' })
    old.close()
    const db = await openDatabase()
    expect((await getOrCreateSettings(db)).timezone).toBe('Asia/Kolkata')
    await createTask(db, draft(), null, now)
    db.close()
    const reopened = await openDatabase()
    expect((await listTasks(reopened))[0]?.subtasks[0]?.title).toBe('Read')
    reopened.close()
  })

  it('migrates version 2 task data and occurrence indexes', async () => {
    const old = await openDB('life-dashboard', 2, {
      upgrade(db) {
        db.createObjectStore('settings', { keyPath: 'id' })
        const tasks = db.createObjectStore('tasks', { keyPath: 'id' })
        tasks.createIndex('by-root', 'rootId')
        tasks.createIndex('by-occurrence', ['rootId', 'occurrenceKey'], { unique: true })
        db.createObjectStore('taskSeries', { keyPath: 'id' }).createIndex('by-root', 'rootId')
        db.createObjectStore('subtasks', { keyPath: 'id' }).createIndex('by-task', 'taskId')
        db.createObjectStore('categories', { keyPath: 'id' })
        db.createObjectStore('tags', { keyPath: 'id' })
      },
    })
    await old.put('tasks', {
      id: 'existing', title: 'Existing task', description: '', dueDate: '2026-03-01', dueTime: '', timezone: 'UTC',
      priority: 'medium', status: 'todo', categoryId: '', category: '', tagIds: [], tags: [],
      createdAt: now, updatedAt: now, completedAt: null, rootId: 'root', seriesId: 'old', occurrenceKey: '2026-03-01',
      overridden: false, deleted: false,
    })
    old.close()
    const db = await openDatabase()
    const existing = (await listTasks(db))[0]!
    expect(existing.title).toBe('Existing task')
    await db.add('tasks', { ...existing, id: 'second', seriesId: 'new' })
    expect(await db.count('tasks')).toBe(2)
    db.close()
  })

  it('converts legacy medium priorities in tasks and recurring templates during upgrade', async () => {
    const old = await openDB('life-dashboard', 5, {
      upgrade(db) {
        db.createObjectStore('settings', { keyPath: 'id' })
        db.createObjectStore('tasks', { keyPath: 'id' })
        db.createObjectStore('taskSeries', { keyPath: 'id' })
        db.createObjectStore('subtasks', { keyPath: 'id' }).createIndex('by-task', 'taskId')
        db.createObjectStore('categories', { keyPath: 'id' })
        db.createObjectStore('tags', { keyPath: 'id' })
        db.createObjectStore('habits', { keyPath: 'id' })
        db.createObjectStore('habitSchedules', { keyPath: 'id' })
        db.createObjectStore('habitDays', { keyPath: 'id' })
        db.createObjectStore('habitEntries', { keyPath: 'id' })
      },
    })
    await old.put('tasks', { id: 'medium', priority: 'medium', title: 'Existing' })
    await old.put('tasks', { id: 'high', priority: 'high', title: 'Important' })
    await old.put('taskSeries', { id: 'series', template: draft(), rootId: 'series' })
    old.close()
    const db = await openDatabase()
    try {
      expect((await db.get('tasks', 'medium'))?.priority).toBe('none')
      expect((await db.get('tasks', 'high'))?.priority).toBe('high')
      expect((await db.get('taskSeries', 'series'))?.template.priority).toBe('none')
      await db.put('tasks', { ...(await db.get('tasks', 'medium'))!, priority: 'medium' })
    } finally {
      db.close()
    }
    const reopened = await openDatabase()
    try {
      expect((await reopened.get('tasks', 'medium'))?.priority).toBe('medium')
    } finally {
      reopened.close()
    }
  })

  it('sorts all four priority levels and persists no priority', async () => {
    const db = await openDatabase()
    try {
      for (const priority of ['none', 'low', 'medium', 'high'] as const) {
        await createTask(db, draft({ title: priority, priority }), null, now)
      }
      const tasks = await listTasks(db)
      expect(sortAndFilter(tasks, 'all', 'priority', 'UTC', now).map((item) => item.priority))
        .toEqual(['high', 'medium', 'low', 'none'])
    } finally {
      db.close()
    }
  })

  it('creates tasks without relying on secure-context-only randomUUID', async () => {
    const input = draft()
    const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('randomUUID unavailable') })
    try {
      const db = await openDatabase()
      await createTask(db, input, 'weekly', now)
      await reconcileTasks(db, now)
      expect((await listTasks(db)).length).toBeGreaterThan(0)
      db.close()
    } finally {
      uuid.mockRestore()
    }
  })

  it('generates unique independent occurrences across repeated and concurrent reconciliation', async () => {
    const first = await openDatabase()
    const second = await openDatabase()
    await createTask(first, draft({ dueDate: '2026-02-28' }), 'daily', now)
    await Promise.all([reconcileTasks(first, now), reconcileTasks(second, now)])
    const tasks = await listTasks(first)
    expect(tasks).toHaveLength(92)
    expect(new Set(tasks.map((task) => task.occurrenceKey)).size).toBe(tasks.length)
    const today = tasks.find((task) => task.occurrenceKey === '2026-03-01')!
    await updateTask(first, today.id, { ...draft(), status: 'completed', subtasks: today.subtasks }, now)
    await reconcileTasks(first, now)
    const saved = await listTasks(first)
    expect(saved.find((task) => task.id === today.id)?.status).toBe('completed')
    expect(saved.find((task) => task.occurrenceKey === '2026-03-02')?.status).toBe('todo')
    first.close()
    second.close()
  })

  it('keeps elapsed and individually edited occurrences when a future schedule changes', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ dueDate: '2026-02-28' }), 'daily', now)
    await reconcileTasks(db, now)
    const tasks = await listTasks(db)
    const past = tasks.find((task) => task.occurrenceKey === '2026-02-28')!
    const future = tasks.find((task) => task.occurrenceKey === '2026-03-02')!
    await updateTask(db, future.id, { ...draft({ title: 'Personal override', dueDate: future.dueDate }), subtasks: future.subtasks }, now)
    await editFutureSeries(db, past.rootId!, draft({ title: 'New plan', dueDate: '2026-03-02' }), 'daily', now)
    await reconcileTasks(db, now)
    const updated = await listTasks(db)
    expect(updated.find((task) => task.id === past.id)?.title).toBe('Review')
    expect(updated.find((task) => task.id === future.id)?.title).toBe('Personal override')
    expect(updated.filter((task) => task.occurrenceKey === '2026-03-02')).toHaveLength(1)
    expect(updated.find((task) => task.occurrenceKey === '2026-03-03')?.title).toBe('New plan')
    db.close()
  })

  it('keeps a deleted occurrence deleted after reconciliation and can end a series', async () => {
    const db = await openDatabase()
    await createTask(db, draft(), 'weekly', now)
    await reconcileTasks(db, now)
    const tasks = await listTasks(db)
    const first = tasks.find((task) => task.occurrenceKey === '2026-03-01')!
    const next = tasks.find((task) => task.occurrenceKey === '2026-03-08')!
    await deleteTask(db, first.id, 'one', 'UTC')
    await reconcileTasks(db, now)
    expect((await listTasks(db)).some((task) => task.id === first.id)).toBe(false)
    await deleteTask(db, next.id, 'future', 'UTC')
    await reconcileTasks(db, now)
    expect(await listTasks(db)).toHaveLength(0)
    db.close()
  })

  it('deletes this and future occurrences without deleting prior history', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ dueDate: '2026-02-28' }), 'daily', now)
    await reconcileTasks(db, now)
    const tasks = await listTasks(db)
    const past = tasks.find((task) => task.occurrenceKey === '2026-02-28')!
    const today = tasks.find((task) => task.occurrenceKey === '2026-03-01')!
    await deleteTask(db, today.id, 'future', 'UTC')
    await reconcileTasks(db, now)
    expect((await listTasks(db)).map((task) => task.id)).toEqual([past.id])
    db.close()
  })

  it('can preserve scheduled instants or local wall times when changing timezone', async () => {
    const db = await openDatabase()
    const settings = await getOrCreateSettings(db)
    await createTask(db, draft({ dueDate: '2026-03-02', dueTime: '09:00' }), null, now)
    await saveSettingsWithTasks(db, { ...settings, timezone: 'Asia/Kolkata' }, 'instant', now)
    let task = (await listTasks(db))[0]!
    expect(displayedDue(task, 'Asia/Kolkata')).toEqual({ date: '2026-03-02', time: '14:30' })
    await saveSettingsWithTasks(db, { ...settings, timezone: 'America/New_York' }, 'wall', now)
    task = (await listTasks(db))[0]!
    expect(task.timezone).toBe('America/New_York')
    expect(displayedDue(task, 'America/New_York').time).toBe('14:30')
    db.close()
  })

  it('shows a far-future series once without creating another occurrence on each reload', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ dueDate: '2027-01-01' }), 'daily', now)
    await reconcileTasks(db, now)
    await reconcileTasks(db, now)
    const tasks = await listTasks(db)
    expect(tasks.map((task) => task.dueDate)).toEqual(['2027-01-01'])
    await deleteTask(db, tasks[0]!.id, 'one', 'UTC')
    await reconcileTasks(db, now)
    expect((await listTasks(db)).map((task) => task.dueDate)).toEqual(['2027-01-02'])
    db.close()
  })

  it('preserves local wall times on occurrences generated after a timezone change', async () => {
    const db = await openDatabase()
    const settings = { ...(await getOrCreateSettings(db)), timezone: 'UTC' }
    await saveSettingsWithTasks(db, settings, 'instant', now)
    await createTask(db, draft({ dueTime: '09:00' }), 'daily', now)
    await reconcileTasks(db, now)
    await saveSettingsWithTasks(db, { ...settings, timezone: 'Asia/Kolkata' }, 'instant', now)
    await saveSettingsWithTasks(db, { ...settings, timezone: 'America/New_York' }, 'wall', now)
    await reconcileTasks(db, '2026-07-01T12:00:00Z')
    const july = (await listTasks(db)).find((task) => task.occurrenceKey === '2026-07-01')!
    expect(displayedDue(july, 'America/New_York')).toEqual({ date: '2026-07-01', time: '14:30' })
    db.close()
  })

  it('preserves today and future overrides when a schedule moves across a date boundary', async () => {
    const db = await openDatabase()
    const settings = { ...(await getOrCreateSettings(db)), timezone: 'UTC' }
    await saveSettingsWithTasks(db, settings, 'instant', now)
    await createTask(db, draft({ dueDate: '2026-02-28', dueTime: '23:00' }), 'daily', now)
    await reconcileTasks(db, now)
    await saveSettingsWithTasks(db, { ...settings, timezone: 'Pacific/Kiritimati' }, 'instant', now)
    const tasks = await listTasks(db)
    const today = tasks.find((task) => task.occurrenceKey === '2026-03-01')!
    const next = tasks.find((task) => task.occurrenceKey === '2026-03-02')!
    await updateTask(db, next.id, { ...draft({ title: 'Override', dueDate: next.dueDate, dueTime: next.dueTime }), subtasks: next.subtasks }, now)
    await editFutureSeries(db, today.rootId!, draft({ title: 'New plan', dueDate: '2026-03-03', dueTime: '13:00', timezone: 'Pacific/Kiritimati' }), 'daily', now)
    await reconcileTasks(db, now)
    const updated = await listTasks(db)
    expect(updated.some((task) => task.id === today.id)).toBe(true)
    const marchThird = updated.filter((task) => displayedDue(task, 'Pacific/Kiritimati').date === '2026-03-03')
    expect(marchThird).toHaveLength(1)
    expect(marchThird[0]?.title).toBe('Override')
    db.close()
  })
})

describe('task dates', () => {
  it('clamps a monthly anchor without shifting later months', () => {
    expect(nextOccurrence('2026-01-31', 'monthly', '2026-01-31')).toBe('2026-02-28')
    expect(nextOccurrence('2026-02-28', 'monthly', '2026-01-31')).toBe('2026-03-31')
  })

  it('compares date-only deadlines after local day end and resolves DST gaps', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ dueDate: '2026-03-08', timezone: 'America/New_York' }), null, now)
    const task = (await listTasks(db))[0]!
    expect(isOverdue(task, 'America/New_York', '2026-03-09T03:59:00Z')).toBe(false)
    expect(isOverdue(task, 'America/New_York', '2026-03-09T04:00:00Z')).toBe(true)
    expect(displayedDue({ ...task, dueTime: '02:30' }, 'America/New_York').time).toBe('03:30')
    db.close()
  })

  it('filters today, upcoming and overdue tasks and sorts by priority', async () => {
    const db = await openDatabase()
    await createTask(db, draft({ title: 'Past', dueDate: '2026-02-28', priority: 'low' }), null, now)
    await createTask(db, draft({ title: 'Today', dueDate: '2026-03-01', priority: 'high' }), null, now)
    await createTask(db, draft({ title: 'Done', dueDate: '2026-03-01', status: 'completed' }), null, now)
    await createTask(db, draft({ title: 'Soon', dueDate: '2026-03-02' }), null, now)
    const tasks = await listTasks(db)
    const titles = (filter: 'today' | 'upcoming' | 'overdue') =>
      sortAndFilter(tasks, filter, 'due', 'UTC', now).map((task) => task.title).sort()
    expect(titles('today')).toEqual(['Done', 'Today'])
    expect(titles('upcoming')).toEqual(['Soon', 'Today'])
    expect(titles('overdue')).toEqual(['Past'])
    expect(sortAndFilter(tasks, 'all', 'priority', 'UTC', now)[0]?.title).toBe('Today')
    db.close()
  })
})
