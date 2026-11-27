import { Temporal } from '@js-temporal/polyfill'
import type { Settings } from './database'
import { addDays, displayedDue } from './task-date'
import type { TaskWithSubtasks } from './task-types'

export type CalendarView = 'month' | 'week' | 'day'

export function startOfWeek(date: string, weekStartsOn: Settings['weekStartsOn']): string {
  const day = Temporal.PlainDate.from(date)
  const first = weekStartsOn === 'monday' ? 1 : 7
  return day.subtract({ days: (day.dayOfWeek - first + 7) % 7 }).toString()
}

export function calendarRange(date: string, view: CalendarView, weekStartsOn: Settings['weekStartsOn']): { start: string; end: string } {
  if (view === 'day') return { start: date, end: date }
  const start = view === 'week' ? startOfWeek(date, weekStartsOn) : startOfWeek(Temporal.PlainDate.from(date).with({ day: 1 }).toString(), weekStartsOn)
  return { start, end: addDays(start, view === 'week' ? 6 : 41) }
}

export function calendarDates(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(start, index))
}

export function groupCalendarTasks(tasks: TaskWithSubtasks[], timezone: string): Map<string, TaskWithSubtasks[]> {
  const result = new Map<string, TaskWithSubtasks[]>()
  for (const task of tasks) {
    const due = displayedDue(task, timezone)
    if (!due.date || task.deleted) continue
    const group = result.get(due.date) ?? []
    group.push(task)
    result.set(due.date, group)
  }
  for (const group of result.values()) {
    group.sort((a, b) => {
      const aTime = displayedDue(a, timezone).time
      const bTime = displayedDue(b, timezone).time
      return (aTime || '99:99').localeCompare(bTime || '99:99') || a.createdAt.localeCompare(b.createdAt)
    })
  }
  return result
}

export function pendingCount(tasks: TaskWithSubtasks[]): number {
  return tasks.filter((task) => task.status !== 'completed').length
}
