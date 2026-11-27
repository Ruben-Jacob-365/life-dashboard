import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportBackup, parseBackup, restoreBackup } from './backup'
import { getOrCreateSettings, openDatabase, saveSettings, type Settings } from './database'
import { createHabit, listHabitViews, setHabitProgress, setHabitStatus } from './habits'
import { createTask, deleteTask, editFutureSeries, listTasks, reconcileTasks } from './tasks'
import type { TaskDraft } from './task-types'

const now = '2026-03-02T12:00:00Z'
const settings: Settings = { id: 'settings', timezone: 'UTC', theme: 'dark', weekStartsOn: 'sunday' }
const task: TaskDraft = {
  title: 'Review', description: 'Notes', dueDate: '2026-03-02', dueTime: '15:00', timezone: 'UTC',
  priority: 'high', status: 'todo', category: 'Legacy', tags: ['Work'],
  subtasks: [{ id: 'subtask-1', title: 'Read', completed: false }],
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  await deleteDB('life-dashboard')
})

async function seed() {
  const db = await openDatabase()
  await getOrCreateSettings(db)
  await saveSettings(db, settings)
  await createTask(db, task, null, now, { date: '2026-03-02', time: '14:00', timezone: 'UTC' })
  await createTask(db, { ...task, subtasks: [] }, 'daily', now)
  await reconcileTasks(db, now)
  await createHabit(db, settings, {
    name: 'Read', description: '', startDate: '2026-03-01', durationDays: null, frequency: 'daily',
    weekdays: [], intervalDays: 2, weeklyTarget: 1, goalType: 'amount', targetAmount: 2, unit: 'pages',
  })
  const habit = (await listHabitViews(db, settings))[0]!
  await setHabitProgress(db, settings, habit.habit.id, '2026-03-02', 2)
  await db.put('habitEntries', { id: `${habit.habit.id}:2026-03-01`, habitId: habit.habit.id, date: '2026-03-01', value: 3, updatedAt: now })
  await setHabitStatus(db, settings, habit.habit.id, 'archived')
  return db
}

describe('backup and restore', () => {
  it('round-trips every store and replaces changes made after export', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await seed()
    try {
      const backup = await exportBackup(db)
      expect(backup.data.tasks.length).toBeGreaterThan(1)
      expect(backup.data.taskSeries).toHaveLength(1)
      expect(backup.data.habitEntries.map((entry) => entry.value)).toEqual([3, 2])
      expect(backup.data.habits[0]?.status).toBe('archived')
      await createTask(db, { ...task, title: 'Later', subtasks: [] }, null, now)
      await saveSettings(db, { ...settings, theme: 'light' })
      await restoreBackup(db, parseBackup(JSON.stringify(backup)))
      const restored = await exportBackup(db)
      expect(restored.data).toEqual(backup.data)
      expect((await listTasks(db)).some((item) => item.title === 'Later')).toBe(false)
      expect((await getOrCreateSettings(db)).theme).toBe('dark')
    } finally {
      db.close()
    }
  })

  it('rejects invalid versions, duplicate IDs and broken relationships without modifying data', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await seed()
    try {
      const backup = await exportBackup(db)
      expect(() => parseBackup('{')).toThrow('not valid JSON')
      expect(() => parseBackup(JSON.stringify({ ...backup, databaseVersion: 7 }))).toThrow('unsupported backup')
      expect(() => parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, futureStore: [] } }))).toThrow('unsupported backup')
      expect(() => parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, tasks: [...backup.data.tasks, backup.data.tasks[0]] } }))).toThrow('duplicate tasks IDs')
      expect(() => parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, habitSchedules: [] } }))).toThrow('habit day')
      expect(() => parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, subtasks: [{ ...backup.data.subtasks[0], taskId: 'missing' }] } }))).toThrow('missing task')
      expect(() => parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, habits: [{ ...backup.data.habits[0], startDate: 'invalid' }] } }))).toThrow('Invalid date')
      expect((await exportBackup(db)).data).toEqual(backup.data)
    } finally {
      db.close()
    }
  })

  it('converts medium priorities in version 5 backups but preserves version 6 medium priorities', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await seed()
    try {
      await createTask(db, { ...task, priority: 'medium', title: 'Medium', subtasks: [] }, null, now)
      await createTask(db, { ...task, priority: 'medium', subtasks: [] }, 'weekly', now)
      await reconcileTasks(db, now)
      const backup = await exportBackup(db)
      expect(parseBackup(JSON.stringify(backup)).data.tasks.some((item) => item.priority === 'medium')).toBe(true)
      const converted = parseBackup(JSON.stringify({ ...backup, databaseVersion: 5 }))
      expect(converted.databaseVersion).toBe(6)
      expect(converted.data.tasks.some((item) => item.priority === 'medium')).toBe(false)
      expect(converted.data.taskSeries.some((item) => item.template.priority === 'medium')).toBe(false)
      expect(converted.data.tasks.some((item) => item.priority === 'high')).toBe(true)
      await restoreBackup(db, converted)
      expect((await exportBackup(db)).data).toEqual(converted.data)
    } finally {
      db.close()
    }
  })

  it('exports edited recurring schedules and deleted occurrence tombstones without losing history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await seed()
    try {
      const occurrence = (await listTasks(db)).find((item) => item.rootId && item.dueDate === '2026-03-02')!
      await editFutureSeries(db, occurrence.rootId!, { ...task, dueDate: '2026-03-03', title: 'Updated series' }, 'weekly', now)
      await deleteTask(db, occurrence.id, 'one', 'UTC')
      const backup = await exportBackup(db)
      expect(backup.data.taskSeries).toHaveLength(2)
      expect(backup.data.tasks.find((item) => item.id === occurrence.id)?.deleted).toBe(true)
      await restoreBackup(db, backup)
      expect((await exportBackup(db)).data).toEqual(backup.data)
    } finally {
      db.close()
    }
  })

  it('rolls back all stores if a write fails after the restore has started', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await seed()
    try {
      const backup = await exportBackup(db)
      await createTask(db, { ...task, title: 'Keep on failure', subtasks: [] }, null, now)
      const before = (await exportBackup(db)).data
      const add = IDBObjectStore.prototype.add
      const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === 'habits') throw new DOMException('Storage full', 'QuotaExceededError')
        return key === undefined ? add.call(this, value) : add.call(this, value, key)
      })
      await expect(restoreBackup(db, backup)).rejects.toThrow('Storage full')
      spy.mockRestore()
      expect((await exportBackup(db)).data).toEqual(before)
    } finally {
      db.close()
    }
  })

  it('rolls back all stores when an IndexedDB request fails asynchronously', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await seed()
    try {
      const backup = await exportBackup(db)
      await createTask(db, { ...task, title: 'Keep after constraint error', subtasks: [] }, null, now)
      const before = (await exportBackup(db)).data
      const add = IDBObjectStore.prototype.add
      let injected = false
      const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === 'tasks' && !injected) {
          injected = true
          add.call(this, value)
        }
        return key === undefined ? add.call(this, value) : add.call(this, value, key)
      })
      await expect(restoreBackup(db, backup)).rejects.toThrow()
      spy.mockRestore()
      expect((await exportBackup(db)).data).toEqual(before)
    } finally {
      db.close()
    }
  })
})
