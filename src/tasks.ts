import type { Database, Settings } from './database'
import { isValidTimezone } from './database'
import { newId } from './ids'
import { Temporal } from '@js-temporal/polyfill'
import { addDays, displayedDue, isFutureTask, isOverdue, localDate, nextOccurrence, validDate, validTime } from './task-date'
import type { NamedValue, SubtaskDraft, TaskDraft, TaskFrequency, TaskRecord, TaskReminder, TaskReminderInput, TaskSeries, TaskWithSubtasks } from './task-types'

const BATCH_SIZE = 200
const FUTURE_DAYS = 90

export function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase('en-US')
}

function cleanDraft(draft: TaskDraft): TaskDraft {
  const title = draft.title.trim()
  const category = draft.category.trim()
  if (!title) throw new Error('A title is required.')
  if (draft.dueDate && !validDate(draft.dueDate)) throw new Error('Enter a valid due date.')
  if (!validTime(draft.dueTime)) throw new Error('Enter a valid due time.')
  if (draft.dueTime && !draft.dueDate) throw new Error('Choose a due date before setting a time.')
  if (!isValidTimezone(draft.timezone)) throw new Error('Enter a valid time zone.')
  if (!['none', 'low', 'medium', 'high'].includes(draft.priority)) throw new Error('Invalid priority.')
  if (!['todo', 'in-progress', 'completed'].includes(draft.status)) throw new Error('Invalid status.')
  const tags = [...new Map(draft.tags.map((tag) => tag.trim()).filter(Boolean).map((tag) => [normalizeName(tag), tag])).values()]
  const subtasks = draft.subtasks.map((item) => ({ ...item, title: item.title.trim() }))
  if (subtasks.some((item) => !item.title)) throw new Error('Subtasks cannot be empty.')
  if (new Set(subtasks.map((item) => item.id)).size !== subtasks.length) throw new Error('Duplicate subtask IDs.')
  return { ...draft, title, description: draft.description.trim(), category, tags, subtasks }
}

function names(draft: TaskDraft): { category: NamedValue | null; tags: NamedValue[] } {
  return {
    category: draft.category ? { id: normalizeName(draft.category), name: draft.category } : null,
    tags: draft.tags.map((name) => ({ id: normalizeName(name), name })),
  }
}

function record(draft: TaskDraft, id: string, now: string): TaskRecord {
  return {
    id, title: draft.title, description: draft.description, dueDate: draft.dueDate,
    dueTime: draft.dueTime, timezone: draft.timezone, priority: draft.priority,
    status: draft.status, categoryId: normalizeName(draft.category), category: draft.category,
    tagIds: draft.tags.map(normalizeName), tags: draft.tags, createdAt: now, updatedAt: now,
    completedAt: draft.status === 'completed' ? now : null, overridden: false, deleted: false,
  }
}

function freshSubtasks(items: SubtaskDraft[]): SubtaskDraft[] {
  return items.map(({ title }) => ({ id: newId(), title, completed: false }))
}

function reminderFromInput(input: TaskReminderInput): TaskReminder {
  if (!validDate(input.date) || !input.time || !validTime(input.time) || !isValidTimezone(input.timezone)) {
    throw new Error('Choose a valid reminder date and time.')
  }
  const scheduledAt = Temporal.PlainDateTime.from(`${input.date}T${input.time}`)
    .toZonedDateTime(input.timezone, { disambiguation: 'compatible' }).toInstant().toString()
  return { scheduledAt, state: 'pending', notifiedAt: null }
}

export function seriesDraftAt(series: TaskSeries, date: string): TaskDraft {
  let draft = { ...series.template, dueDate: date, status: 'todo' as const }
  for (const conversion of series.wallConversions ?? []) {
    const due = displayedDue(draft, conversion.from)
    draft = { ...draft, dueDate: due.date, dueTime: due.time, timezone: conversion.to }
  }
  return draft
}

export async function createTask(db: Database, input: TaskDraft, frequency: TaskFrequency | null, now = new Date().toISOString(), reminder?: TaskReminderInput | null): Promise<void> {
  const draft = cleanDraft(input)
  if (frequency && !['daily', 'weekly', 'monthly'].includes(frequency)) throw new Error('Invalid recurrence.')
  if (frequency && !draft.dueDate) throw new Error('Choose a due date for a recurring task.')
  if (frequency && reminder) throw new Error('Set reminders on individual recurring occurrences after creating the series.')
  if (reminder && draft.status === 'completed') throw new Error('Reopen the task before setting a reminder.')
  const alert = reminder ? reminderFromInput(reminder) : undefined
  const tx = db.transaction(['tasks', 'taskSeries', 'subtasks', 'categories', 'tags'], 'readwrite')
  const named = names(draft)
  if (named.category) await tx.objectStore('categories').put(named.category)
  for (const tag of named.tags) await tx.objectStore('tags').put(tag)
  if (frequency) {
    const id = newId()
    const series: TaskSeries = {
      id, rootId: id, frequency, anchorDate: draft.dueDate, nextDate: draft.dueDate,
      endsBefore: null, template: { ...draft, status: 'todo' }, createdAt: now,
    }
    await tx.objectStore('taskSeries').add(series)
  } else {
    const task = record(draft, newId(), now)
    if (alert) task.reminder = alert
    await tx.objectStore('tasks').add(task)
    for (const [position, subtask] of draft.subtasks.entries()) {
      await tx.objectStore('subtasks').add({ ...subtask, taskId: task.id, position })
    }
  }
  await tx.done
}

export async function reconcileTasks(db: Database, now = new Date().toISOString(), onProgress?: (count: number) => void, throughDate?: string): Promise<void> {
  if (throughDate && !validDate(throughDate)) throw new Error('Enter a valid recurrence horizon.')
  const seriesList = await db.getAll('taskSeries')
  let processed = 0
  for (const item of seriesList) {
    for (;;) {
      const tx = db.transaction(['tasks', 'taskSeries', 'subtasks'], 'readwrite')
      const seriesStore = tx.objectStore('taskSeries')
      const series = await seriesStore.get(item.id)
      if (!series) {
        await tx.done
        break
      }
      const rollingHorizon = addDays(localDate(series.template.timezone, now), FUTURE_DAYS)
      const horizon = throughDate && throughDate > rollingHorizon ? throughDate : rollingHorizon
      const tasks = tx.objectStore('tasks')
      const today = localDate(series.template.timezone, now)
      const upcoming = (task: TaskRecord) => task.seriesId === series.id && !task.deleted &&
        task.status !== 'completed' && displayedDue(task, series.template.timezone).date >= today &&
        !isOverdue(task, series.template.timezone, now)
      let batch = 0
      let needsUpcoming = !(await tasks.index('by-root').getAll(series.rootId)).some(upcoming)
      while ((series.nextDate <= horizon || needsUpcoming) && (!series.endsBefore || series.nextDate < series.endsBefore) && batch < BATCH_SIZE) {
        const occurrenceKey = series.nextDate
        if (!(series.excludedDates ?? []).includes(occurrenceKey)) {
          const existing = await tasks.index('by-occurrence').get([series.id, occurrenceKey])
          if (!existing) {
            const draft = seriesDraftAt(series, occurrenceKey)
            const task: TaskRecord = {
              ...record(draft, newId(), series.createdAt),
              seriesId: series.id, rootId: series.rootId, occurrenceKey,
              scheduledDate: draft.dueDate, scheduledTime: draft.dueTime, scheduledTimezone: draft.timezone,
            }
            await tasks.add(task)
            for (const [position, subtask] of freshSubtasks(draft.subtasks).entries()) {
              await tx.objectStore('subtasks').add({ ...subtask, taskId: task.id, position })
            }
            if (upcoming(task)) needsUpcoming = false
          } else if (upcoming(existing)) {
            needsUpcoming = false
          }
        }
        series.nextDate = nextOccurrence(series.nextDate, series.frequency, series.anchorDate)
        batch += 1
      }
      await seriesStore.put(series)
      await tx.done
      processed += batch
      if (batch) onProgress?.(processed)
      if (batch < BATCH_SIZE) break
    }
  }
}

export async function listTasks(db: Database): Promise<TaskWithSubtasks[]> {
  const tx = db.transaction(['tasks', 'subtasks'], 'readonly')
  const tasks = await tx.objectStore('tasks').getAll()
  const subtasks = await tx.objectStore('subtasks').getAll()
  await tx.done
  const byTask = new Map<string, SubtaskDraft[]>()
  for (const item of subtasks.sort((a, b) => a.position - b.position)) {
    const group = byTask.get(item.taskId) ?? []
    group.push({ id: item.id, title: item.title, completed: item.completed })
    byTask.set(item.taskId, group)
  }
  return tasks.filter((task) => !task.deleted).map((task) => ({ ...task, subtasks: byTask.get(task.id) ?? [] }))
}

export async function taskSuggestions(db: Database): Promise<{ categories: NamedValue[]; tags: NamedValue[] }> {
  const tx = db.transaction(['categories', 'tags'], 'readonly')
  const categories = await tx.objectStore('categories').getAll()
  const tags = await tx.objectStore('tags').getAll()
  await tx.done
  return { categories, tags }
}

export async function updateTask(db: Database, id: string, input: TaskDraft, now = new Date().toISOString(), reminder?: TaskReminderInput | null): Promise<void> {
  const draft = cleanDraft(input)
  if (reminder && draft.status === 'completed') throw new Error('Reopen the task before setting a reminder.')
  const alert = reminder ? reminderFromInput(reminder) : undefined
  const tx = db.transaction(['tasks', 'subtasks', 'categories', 'tags'], 'readwrite')
  const tasks = tx.objectStore('tasks')
  const old = await tasks.get(id)
  if (!old || old.deleted) {
    await tx.done
    throw new Error('This task no longer exists.')
  }
  const named = names(draft)
  if (named.category) await tx.objectStore('categories').put(named.category)
  for (const tag of named.tags) await tx.objectStore('tags').put(tag)
  const updated: TaskRecord = {
    ...old, ...record(draft, id, old.createdAt), updatedAt: now,
    completedAt: draft.status === 'completed' ? old.completedAt ?? now : null,
    overridden: !!old.rootId || old.overridden,
  }
  if (reminder === null) delete updated.reminder
  else if (alert) updated.reminder = alert
  if (draft.status === 'completed' && updated.reminder) updated.reminder = { ...updated.reminder, state: 'dismissed' }
  await tasks.put(updated)
  const subtaskStore = tx.objectStore('subtasks')
  const oldSubtasks = await subtaskStore.index('by-task').getAllKeys(id)
  for (const subtaskId of oldSubtasks) await subtaskStore.delete(subtaskId)
  for (const [position, subtask] of draft.subtasks.entries()) {
    await subtaskStore.add({ ...subtask, taskId: id, position })
  }
  await tx.done
}

export async function editFutureSeries(db: Database, rootId: string, input: TaskDraft, frequency: TaskFrequency, now = new Date().toISOString()): Promise<void> {
  const draft = cleanDraft(input)
  if (!['daily', 'weekly', 'monthly'].includes(frequency)) throw new Error('Invalid recurrence.')
  if (!draft.dueDate) throw new Error('Choose a due date for a recurring task.')
  const cutoff = addDays(localDate(draft.timezone, now), 1)
  if (draft.dueDate < cutoff) throw new Error('The new schedule must start after today.')
  await reconcileTasks(db, now)
  const tx = db.transaction(['tasks', 'taskSeries', 'subtasks', 'categories', 'tags'], 'readwrite')
  const seriesStore = tx.objectStore('taskSeries')
  const versions = await seriesStore.index('by-root').getAll(rootId)
  const active = versions.find((version) => !version.endsBefore)
  if (!active) {
    await tx.done
    throw new Error('This recurring series has ended.')
  }
  const tasks = tx.objectStore('tasks')
  const existing = await tasks.index('by-root').getAll(rootId)
  const activeFuture = existing.filter((task) => task.seriesId === active.id && task.occurrenceKey && scheduledInZone(task, draft.timezone).date >= cutoff)
    .map((task) => task.occurrenceKey!).sort()
  active.endsBefore = activeFuture[0] ?? active.nextDate
  await seriesStore.put(active)
  const excludedDates = new Set<string>()
  for (const task of existing) {
    const slot = scheduledInZone(task, draft.timezone)
    if (slot.date >= cutoff && task.overridden) excludedDates.add(slot.date)
    if (slot.date >= cutoff && !task.overridden) {
      for (const subtaskId of await tx.objectStore('subtasks').index('by-task').getAllKeys(task.id)) {
        await tx.objectStore('subtasks').delete(subtaskId)
      }
      await tasks.delete(task.id)
    }
  }
  const named = names(draft)
  if (named.category) await tx.objectStore('categories').put(named.category)
  for (const tag of named.tags) await tx.objectStore('tags').put(tag)
  await seriesStore.add({
    id: newId(), rootId, frequency, anchorDate: draft.dueDate,
    nextDate: draft.dueDate, endsBefore: null, template: { ...draft, status: 'todo' }, createdAt: now,
    excludedDates: [...excludedDates],
  })
  await tx.done
}

function scheduledInZone(task: TaskRecord, timezone: string): { date: string; time: string } {
  return displayedDue({
    dueDate: task.scheduledDate ?? task.dueDate,
    dueTime: task.scheduledTime ?? task.dueTime,
    timezone: task.scheduledTimezone ?? task.timezone,
  }, timezone)
}

export async function deleteTask(db: Database, id: string, scope: 'one' | 'future' | 'series', timezone: string): Promise<void> {
  if (scope === 'future') await reconcileTasks(db)
  const tx = db.transaction(['tasks', 'taskSeries', 'subtasks'], 'readwrite')
  const tasks = tx.objectStore('tasks')
  const task = await tasks.get(id)
  if (!task || task.deleted) {
    await tx.done
    throw new Error('This task no longer exists.')
  }
  if (!task.rootId && scope !== 'one') {
    await tx.done
    throw new Error('This task is not recurring.')
  }
  if (scope === 'one' && task.rootId) {
    await tasks.put({ ...task, deleted: true, overridden: true })
  } else {
    const targets = task.rootId && scope !== 'one' ? await tasks.index('by-root').getAll(task.rootId) : [task]
    const cutoff = scheduledInZone(task, timezone).date
    for (const target of targets) {
      if (scope === 'future' && scheduledInZone(target, timezone).date < cutoff) continue
      for (const subtaskId of await tx.objectStore('subtasks').index('by-task').getAllKeys(target.id)) {
        await tx.objectStore('subtasks').delete(subtaskId)
      }
      await tasks.delete(target.id)
    }
    if (task.rootId && scope !== 'one') {
      const store = tx.objectStore('taskSeries')
      for (const version of await store.index('by-root').getAll(task.rootId)) {
        if (scope === 'series') {
          await store.delete(version.id)
        } else {
          const keys = targets.filter((item) => item.seriesId === version.id && item.occurrenceKey && scheduledInZone(item, timezone).date >= cutoff)
            .map((item) => item.occurrenceKey!).sort()
          const nextSlot = displayedDue(seriesDraftAt(version, version.nextDate), timezone)
          if (nextSlot.date >= cutoff) keys.push(version.nextDate)
          const boundary = keys.sort()[0]
          if (boundary && (!version.endsBefore || version.endsBefore > boundary)) {
            await store.put({ ...version, endsBefore: boundary })
          }
        }
      }
    }
  }
  await tx.done
}

export async function saveSettingsWithTasks(db: Database, settings: Settings, mode: 'instant' | 'wall', now = new Date().toISOString()): Promise<void> {
  if (!isValidTimezone(settings.timezone)) throw new Error('Enter a valid IANA time zone.')
  const current = await db.get('settings', 'settings')
  if (current && current.timezone !== settings.timezone) await reconcileTasks(db, now)
  const tx = db.transaction(['settings', 'tasks', 'taskSeries'], 'readwrite')
  const previous = await tx.objectStore('settings').get('settings')
  if (!previous) {
    await tx.done
    throw new Error('Settings no longer exist.')
  }
  if (previous.timezone !== settings.timezone && mode === 'wall') {
    const tasks = tx.objectStore('tasks')
    for (const task of await tasks.getAll()) {
      if (!task.deleted && task.status !== 'completed' && isFutureTask(task, now, previous.timezone)) {
        const due = displayedDue(task, previous.timezone)
        const slot = scheduledInZone(task, previous.timezone)
        await tasks.put({
          ...task, dueDate: due.date, dueTime: due.time, timezone: settings.timezone,
          ...(task.seriesId ? { scheduledDate: slot.date, scheduledTime: slot.time, scheduledTimezone: settings.timezone } : {}),
        })
      }
    }
    const series = tx.objectStore('taskSeries')
    for (const item of await series.getAll()) {
      if (!item.endsBefore) {
        await series.put({
          ...item,
          wallConversions: [...(item.wallConversions ?? []), { from: previous.timezone, to: settings.timezone }],
        })
      }
    }
  }
  await tx.objectStore('settings').put(settings)
  await tx.done
}
