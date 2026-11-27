import { openDB, unwrap, type DBSchema, type IDBPDatabase } from 'idb'
import type { NamedValue, SubtaskRecord, TaskRecord, TaskSeries } from './task-types'
import type { Habit, HabitDayRecord, HabitEntry, HabitSchedule } from './habit-types'

export type Theme = 'light' | 'dark'

export interface Settings {
  id: 'settings'
  timezone: string
  theme: Theme
  weekStartsOn: 'monday' | 'sunday'
}

interface LifeDashboardDB extends DBSchema {
  settings: {
    key: 'settings'
    value: Settings
  }
  tasks: {
    key: string
    value: TaskRecord
    indexes: {
      'by-root': string
      'by-occurrence': [string, string]
      'by-status': string
      'by-due': string
      'by-category': string
      'by-created': string
    }
  }
  taskSeries: {
    key: string
    value: TaskSeries
    indexes: { 'by-root': string }
  }
  subtasks: {
    key: string
    value: SubtaskRecord
    indexes: { 'by-task': string }
  }
  categories: { key: string; value: NamedValue }
  tags: { key: string; value: NamedValue }
  habits: { key: string; value: Habit }
  habitSchedules: { key: string; value: HabitSchedule; indexes: { 'by-habit': string } }
  habitDays: { key: string; value: HabitDayRecord; indexes: { 'by-habit': string } }
  habitEntries: { key: string; value: HabitEntry; indexes: { 'by-habit': string } }
}

export type Database = IDBPDatabase<LifeDashboardDB>

export async function openDatabase(onBlocked?: () => void): Promise<Database> {
  let connection: Database | undefined
  connection = await openDB<LifeDashboardDB>('life-dashboard', 6, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (oldVersion < 1) db.createObjectStore('settings', { keyPath: 'id' })
      if (oldVersion < 2) {
        const tasks = db.createObjectStore('tasks', { keyPath: 'id' })
        tasks.createIndex('by-root', 'rootId')
        tasks.createIndex('by-occurrence', ['rootId', 'occurrenceKey'], { unique: true })
        const series = db.createObjectStore('taskSeries', { keyPath: 'id' })
        series.createIndex('by-root', 'rootId')
        const subtasks = db.createObjectStore('subtasks', { keyPath: 'id' })
        subtasks.createIndex('by-task', 'taskId')
        db.createObjectStore('categories', { keyPath: 'id' })
        db.createObjectStore('tags', { keyPath: 'id' })
      }
      if (oldVersion < 3) {
        const tasks = transaction.objectStore('tasks')
        tasks.deleteIndex('by-occurrence')
        tasks.createIndex('by-occurrence', ['seriesId', 'occurrenceKey'], { unique: true })
      }
      if (oldVersion < 4) {
        const tasks = transaction.objectStore('tasks')
        tasks.createIndex('by-status', 'status')
        tasks.createIndex('by-due', 'dueDate')
        tasks.createIndex('by-category', 'categoryId')
        tasks.createIndex('by-created', 'createdAt')
      }
      if (oldVersion < 5) {
        db.createObjectStore('habits', { keyPath: 'id' })
        db.createObjectStore('habitSchedules', { keyPath: 'id' }).createIndex('by-habit', 'habitId')
        db.createObjectStore('habitDays', { keyPath: 'id' }).createIndex('by-habit', 'habitId')
        db.createObjectStore('habitEntries', { keyPath: 'id' }).createIndex('by-habit', 'habitId')
      }
      if (oldVersion > 0 && oldVersion < 6) {
        const tasks = unwrap(transaction.objectStore('tasks')).openCursor()
        tasks.onsuccess = () => {
          const cursor = tasks.result
          if (!cursor) return
          if (cursor.value.priority === 'medium') cursor.update({ ...cursor.value, priority: 'none' })
          cursor.continue()
        }
        const series = unwrap(transaction.objectStore('taskSeries')).openCursor()
        series.onsuccess = () => {
          const cursor = series.result
          if (!cursor) return
          if (cursor.value.template.priority === 'medium') {
            cursor.update({ ...cursor.value, template: { ...cursor.value.template, priority: 'none' } })
          }
          cursor.continue()
        }
      }
    },
    blocked() {
      onBlocked?.()
    },
    blocking() {
      connection?.close()
      onBlocked?.()
    },
  })
  return connection
}

export function isValidTimezone(timezone: string): boolean {
  if (!timezone || /^[+-]/.test(timezone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
    return true
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

export function deviceTimezone(): string {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (!timezone || !isValidTimezone(timezone)) {
    throw new Error('Your browser did not provide a valid device time zone.')
  }
  return timezone
}

export async function getOrCreateSettings(db: Database): Promise<Settings> {
  const tx = db.transaction('settings', 'readwrite')
  const existing = await tx.store.get('settings')
  if (existing) {
    await tx.done
    return existing
  }
  const timezone = deviceTimezone()
  const settings: Settings = { id: 'settings', timezone, theme: 'light', weekStartsOn: 'monday' }
  await tx.store.add(settings)
  await tx.done
  return settings
}

export async function saveSettings(db: Database, settings: Settings): Promise<void> {
  if (!isValidTimezone(settings.timezone)) {
    throw new Error('Enter a valid IANA time zone, such as Asia/Kolkata.')
  }
  await db.put('settings', settings)
}
