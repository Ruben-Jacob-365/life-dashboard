import { Temporal } from '@js-temporal/polyfill'
import { z } from 'zod'
import { isValidTimezone, type Database } from './database'
import { validDate, validTime } from './task-date'

const stores = ['settings', 'tasks', 'taskSeries', 'subtasks', 'categories', 'tags', 'habits', 'habitSchedules', 'habitDays', 'habitEntries'] as const
const id = z.string().min(1)
const date = z.string().refine(validDate, 'Invalid date')
const time = z.string().refine(validTime, 'Invalid time')
const timezone = z.string().refine(isValidTimezone, 'Invalid time zone')
const instant = z.string().refine((value) => {
  if (!Number.isFinite(Date.parse(value))) return false
  try {
    Temporal.Instant.from(value)
    return true
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}, 'Invalid timestamp')
const name = z.string().refine((value) => value.trim().length > 0, 'Name cannot be empty')
const positive = z.number().finite().positive()

const subtaskDraft = z.object({ id, title: name, completed: z.boolean() }).passthrough()
const taskDraft = z.object({
  title: name, description: z.string(), dueDate: z.union([date, z.literal('')]), dueTime: time, timezone,
  priority: z.enum(['none', 'low', 'medium', 'high']), status: z.enum(['todo', 'in-progress', 'completed']),
  category: z.string(), tags: z.array(z.string()), subtasks: z.array(subtaskDraft),
}).passthrough().refine((value) => !value.dueTime || !!value.dueDate, 'A time requires a date')
const reminder = z.object({
  scheduledAt: instant, state: z.enum(['pending', 'dismissed']), notifiedAt: instant.nullable(),
}).passthrough()
const task = z.object({
  id, title: name, description: z.string(), dueDate: z.union([date, z.literal('')]), dueTime: time, timezone,
  priority: z.enum(['none', 'low', 'medium', 'high']), status: z.enum(['todo', 'in-progress', 'completed']),
  categoryId: z.string(), category: z.string(), tagIds: z.array(id), tags: z.array(z.string()),
  createdAt: instant, updatedAt: instant, completedAt: instant.nullable(),
  seriesId: id.optional(), rootId: id.optional(), occurrenceKey: date.optional(),
  scheduledDate: date.optional(), scheduledTime: time.optional(), scheduledTimezone: timezone.optional(),
  overridden: z.boolean(), deleted: z.boolean(), reminder: reminder.optional(),
}).passthrough().refine((value) => !value.dueTime || !!value.dueDate, 'A time requires a date')
  .refine((value) => value.tagIds.length === value.tags.length, 'Tag IDs and names must match')
  .refine((value) => (value.status === 'completed') === (value.completedAt !== null), 'Invalid completion timestamp')
const series = z.object({
  id, rootId: id, frequency: z.enum(['daily', 'weekly', 'monthly']), anchorDate: date, nextDate: date,
  endsBefore: date.nullable(), template: taskDraft, createdAt: instant,
  wallConversions: z.array(z.object({ from: timezone, to: timezone }).passthrough()).optional(),
  excludedDates: z.array(date).optional(),
}).passthrough().refine((value) => !!value.template.dueDate && value.nextDate >= value.anchorDate, 'Invalid recurring schedule')
const subtask = subtaskDraft.extend({ taskId: id, position: z.number().int().nonnegative() }).passthrough()
const named = z.object({ id, name }).passthrough()
const habitDraft = z.object({
  name, description: z.string(), startDate: date, durationDays: z.number().int().min(1).max(36500).nullable(),
  frequency: z.enum(['daily', 'weekly', 'weekdays', 'interval']), weekdays: z.array(z.number().int().min(1).max(7)),
  intervalDays: z.number().int().min(1).max(3650), weeklyTarget: z.number().int().min(1).max(7),
  goalType: z.enum(['check', 'amount']), targetAmount: positive, unit: z.string(),
}).passthrough().refine((value) => value.frequency !== 'weekdays' || value.weekdays.length > 0, 'Weekdays are required')
  .refine((value) => value.goalType !== 'amount' || !!value.unit.trim(), 'Amount goals need a unit')
  .refine((value) => value.goalType !== 'check' || value.targetAmount === 1, 'Invalid check-off goal')
  .refine((value) => value.durationDays === null || !validDate(value.startDate) || validDate(Temporal.PlainDate.from(value.startDate).add({ days: value.durationDays - 1 }).toString()), 'Invalid habit end date')
const habit = habitDraft.safeExtend({ id, status: z.enum(['active', 'paused', 'archived']), createdAt: instant, updatedAt: instant }).passthrough()
const habitSchedule = z.object({
  id, habitId: id, draft: habitDraft, from: date, through: date.nullable(), reconciledThrough: date.nullable(),
}).passthrough().refine((value) => !value.through || value.through >= value.from, 'Invalid schedule range')
  .refine((value) => !value.reconciledThrough || value.reconciledThrough >= value.from, 'Invalid reconciliation date')
const habitDay = z.object({
  id, habitId: id, scheduleId: id, date, goalType: z.enum(['check', 'amount']), targetAmount: positive, unit: z.string(),
}).passthrough()
const habitEntry = z.object({
  id, habitId: id, date, value: z.number().finite().nonnegative(), updatedAt: instant,
}).passthrough()
const backupSchema = z.object({
  format: z.literal('life-dashboard-backup'), formatVersion: z.literal(1), databaseVersion: z.union([z.literal(5), z.literal(6)]), exportedAt: instant,
  data: z.object({
    settings: z.array(z.object({ id: z.literal('settings'), timezone, theme: z.enum(['light', 'dark']), weekStartsOn: z.enum(['monday', 'sunday']) }).passthrough()).length(1),
    tasks: z.array(task), taskSeries: z.array(series), subtasks: z.array(subtask),
    categories: z.array(named), tags: z.array(named), habits: z.array(habit),
    habitSchedules: z.array(habitSchedule), habitDays: z.array(habitDay), habitEntries: z.array(habitEntry),
  }).strict(),
}).passthrough()

export type Backup = z.infer<typeof backupSchema>

function assertUnique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw new Error(`Invalid backup: duplicate ${label}.`)
}

export function parseBackup(text: string): Backup {
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('The selected file is not valid JSON.')
    throw error
  }
  const parsed = backupSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new Error(`Invalid or unsupported backup at ${issue.path.join('.') || 'file'}: ${issue.message}.`)
  }
  const backup = parsed.data
  const data = backup.data
  if (backup.databaseVersion === 5) {
    for (const item of data.tasks) if (item.priority === 'medium') item.priority = 'none'
    for (const item of data.taskSeries) if (item.template.priority === 'medium') item.template.priority = 'none'
    backup.databaseVersion = 6
  }
  for (const store of stores) assertUnique(data[store].map((item) => item.id), `${store} IDs`)
  const tasks = new Map(data.tasks.map((item) => [item.id, item]))
  const seriesById = new Map(data.taskSeries.map((item) => [item.id, item]))
  const habits = new Set(data.habits.map((item) => item.id))
  const schedules = new Map(data.habitSchedules.map((item) => [item.id, item]))
  const days = new Map(data.habitDays.map((item) => [item.id, item]))
  const categories = new Set(data.categories.map((item) => item.id))
  const tags = new Set(data.tags.map((item) => item.id))
  const occurrences: string[] = []
  for (const item of data.tasks) {
    if (item.categoryId && !categories.has(item.categoryId)) throw new Error('Invalid backup: a task references a missing category.')
    if (item.tagIds.some((tagId) => !tags.has(tagId))) throw new Error('Invalid backup: a task references a missing tag.')
    if (item.seriesId || item.rootId || item.occurrenceKey) {
      const owner = item.seriesId && seriesById.get(item.seriesId)
      if (!owner || !item.rootId || !item.occurrenceKey || owner.rootId !== item.rootId) {
        throw new Error('Invalid backup: a recurring task references a missing schedule.')
      }
      occurrences.push(JSON.stringify([item.seriesId, item.occurrenceKey]))
    }
  }
  assertUnique(occurrences, 'recurring occurrences')
  for (const item of data.subtasks) {
    if (!tasks.has(item.taskId)) throw new Error('Invalid backup: a subtask references a missing task.')
  }
  for (const item of data.habitSchedules) {
    if (!habits.has(item.habitId)) throw new Error('Invalid backup: a schedule references a missing habit.')
  }
  for (const item of data.habitDays) {
    const schedule = schedules.get(item.scheduleId)
    if (!schedule || schedule.habitId !== item.habitId || item.id !== `${item.habitId}:${item.date}` ||
        item.date < schedule.from || (schedule.through && item.date > schedule.through) ||
        !schedule.reconciledThrough || item.date > schedule.reconciledThrough ||
        item.goalType !== schedule.draft.goalType || item.targetAmount !== schedule.draft.targetAmount || item.unit !== schedule.draft.unit) {
      throw new Error('Invalid backup: a habit day does not match its schedule.')
    }
  }
  for (const item of data.habitEntries) {
    const day = days.get(item.id)
    if (!day || day.habitId !== item.habitId || day.date !== item.date ||
        (day.goalType === 'check' && item.value !== 0 && item.value !== 1)) {
      throw new Error('Invalid backup: a habit entry does not match its scheduled day.')
    }
  }
  return backup
}

export async function exportBackup(db: Database): Promise<Backup> {
  if (db.version !== 6) throw new Error('This database version is not supported for backup.')
  const tx = db.transaction(stores, 'readonly')
  const [settings, tasks, taskSeries, subtasks, categories, tags, habits, habitSchedules, habitDays, habitEntries] = await Promise.all([
    tx.objectStore('settings').getAll(), tx.objectStore('tasks').getAll(), tx.objectStore('taskSeries').getAll(),
    tx.objectStore('subtasks').getAll(), tx.objectStore('categories').getAll(), tx.objectStore('tags').getAll(),
    tx.objectStore('habits').getAll(), tx.objectStore('habitSchedules').getAll(), tx.objectStore('habitDays').getAll(),
    tx.objectStore('habitEntries').getAll(),
  ])
  await tx.done
  return parseBackup(JSON.stringify({
    format: 'life-dashboard-backup', formatVersion: 1, databaseVersion: db.version, exportedAt: new Date().toISOString(),
    data: { settings, tasks, taskSeries, subtasks, categories, tags, habits, habitSchedules, habitDays, habitEntries },
  }))
}

export async function restoreBackup(db: Database, backup: Backup): Promise<void> {
  if (db.version !== 6) throw new Error('This database version is not supported for restore.')
  const validated = parseBackup(JSON.stringify(backup))
  const tx = db.transaction(stores, 'readwrite')
  const requests: Promise<unknown>[] = []
  try {
    for (const store of stores) requests.push(tx.objectStore(store).clear())
    for (const item of validated.data.settings) requests.push(tx.objectStore('settings').add(item))
    for (const item of validated.data.tasks) requests.push(tx.objectStore('tasks').add(item))
    for (const item of validated.data.taskSeries) requests.push(tx.objectStore('taskSeries').add(item))
    for (const item of validated.data.subtasks) requests.push(tx.objectStore('subtasks').add(item))
    for (const item of validated.data.categories) requests.push(tx.objectStore('categories').add(item))
    for (const item of validated.data.tags) requests.push(tx.objectStore('tags').add(item))
    for (const item of validated.data.habits) requests.push(tx.objectStore('habits').add(item))
    for (const item of validated.data.habitSchedules) requests.push(tx.objectStore('habitSchedules').add(item))
    for (const item of validated.data.habitDays) requests.push(tx.objectStore('habitDays').add(item))
    for (const item of validated.data.habitEntries) requests.push(tx.objectStore('habitEntries').add(item))
    await Promise.all([...requests, tx.done])
  } catch (error) {
    try {
      tx.abort()
    } catch (abortError) {
      if (!(abortError instanceof DOMException && abortError.name === 'InvalidStateError')) throw abortError
    }
    await Promise.allSettled([...requests, tx.done])
    throw error
  }
}
