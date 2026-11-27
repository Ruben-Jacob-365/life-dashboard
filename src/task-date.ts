import { Temporal } from '@js-temporal/polyfill'
import type { TaskFrequency, TaskRecord } from './task-types'

export function localDate(timezone: string, now: string = new Date().toISOString()): string {
  return Temporal.Instant.from(now).toZonedDateTimeISO(timezone).toPlainDate().toString()
}

export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString()
}

export function nextOccurrence(date: string, frequency: TaskFrequency, anchorDate: string): string {
  const current = Temporal.PlainDate.from(date)
  if (frequency === 'daily') return current.add({ days: 1 }).toString()
  if (frequency === 'weekly') return current.add({ weeks: 1 }).toString()
  const nextMonth = current.with({ day: 1 }).add({ months: 1 })
  return nextMonth.with({ day: Math.min(Temporal.PlainDate.from(anchorDate).day, nextMonth.daysInMonth) }).toString()
}

export function dueInstant(task: Pick<TaskRecord, 'dueDate' | 'dueTime' | 'timezone'>): Temporal.Instant {
  return Temporal.PlainDateTime.from(`${task.dueDate}T${task.dueTime}`)
    .toZonedDateTime(task.timezone, { disambiguation: 'compatible' }).toInstant()
}

export function displayedDue(task: Pick<TaskRecord, 'dueDate' | 'dueTime' | 'timezone'>, timezone: string): { date: string; time: string } {
  if (!task.dueTime) return { date: task.dueDate, time: '' }
  const zoned = dueInstant(task).toZonedDateTimeISO(timezone)
  return { date: zoned.toPlainDate().toString(), time: zoned.toPlainTime().toString({ smallestUnit: 'minute' }) }
}

export function formatDueDate(date: string, timezone: string, now: string): string {
  const today = localDate(timezone, now)
  if (date === today) return 'Today'
  if (date === addDays(today, 1)) return 'Tomorrow'
  if (date === addDays(today, -1)) return 'Yesterday'
  const due = Temporal.PlainDate.from(date)
  const suffix = due.day % 100 >= 11 && due.day % 100 <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[due.day % 10] ?? 'th'
  const year = due.year === Temporal.PlainDate.from(today).year ? '' : `, ${due.year}`
  return `${due.toLocaleString('en-US', { month: 'short' })} ${due.day}${suffix}${year}`
}

export function isOverdue(task: TaskRecord, timezone: string, now: string = new Date().toISOString()): boolean {
  if (task.status === 'completed' || !task.dueDate) return false
  if (!task.dueTime) return task.dueDate < localDate(timezone, now)
  return Temporal.Instant.compare(dueInstant(task), Temporal.Instant.from(now)) < 0
}

export function isFutureTask(task: TaskRecord, now: string, timezone = task.timezone): boolean {
  if (!task.dueDate) return false
  if (!task.dueTime) return task.dueDate >= localDate(timezone, now)
  return Temporal.Instant.compare(dueInstant(task), Temporal.Instant.from(now)) >= 0
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  try {
    return Temporal.PlainDate.from(value).toString() === value
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

export function validTime(value: string): boolean {
  return value === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}
