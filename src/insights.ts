import { Temporal } from '@js-temporal/polyfill'
import { calendarDates, startOfWeek } from './calendar'
import type { Settings } from './database'
import type { HabitView } from './habit-types'
import { addDays, displayedDue, dueInstant, isOverdue, localDate } from './task-date'
import type { TaskWithSubtasks } from './task-types'

export interface ActivityBucket {
  start: string
  end: string
  tasks: number
  habits: number
}

export interface ScheduleItem {
  id: string
  title: string
  kind: 'task' | 'reminder'
  instant: string
}

export function weeklyTaskInsights(tasks: TaskWithSubtasks[], settings: Settings, now: string) {
  const today = localDate(settings.timezone, now)
  const start = startOfWeek(today, settings.weekStartsOn)
  const completed = tasks.filter((task) => {
    if (task.deleted || task.status !== 'completed' || !task.completedAt) return false
    const date = localDate(settings.timezone, task.completedAt)
    return date >= start && date <= today
  })
  const tags = new Map<string, { id: string; name: string; count: number }>()
  let untagged = 0
  for (const task of completed) {
    if (!task.tagIds.length) {
      untagged++
      continue
    }
    task.tagIds.forEach((id, index) => {
      const current = tags.get(id)
      if (current) current.count++
      else tags.set(id, { id, name: task.tags[index]!, count: 1 })
    })
  }
  const tagCounts = [...tags.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  return { completed, tagCounts, untagged }
}

export function overdueAging(tasks: TaskWithSubtasks[], settings: Settings, now: string) {
  const today = Temporal.PlainDate.from(localDate(settings.timezone, now))
  const buckets = [
    { label: 'Today', count: 0 },
    { label: '1–3 days', count: 0 },
    { label: '4–7 days', count: 0 },
    { label: '8+ days', count: 0 },
  ]
  for (const task of tasks) {
    if (task.deleted || !isOverdue(task, settings.timezone, now)) continue
    const due = Temporal.PlainDate.from(displayedDue(task, settings.timezone).date)
    const days = due.until(today, { largestUnit: 'day' }).days
    buckets[days === 0 ? 0 : days <= 3 ? 1 : days <= 7 ? 2 : 3]!.count++
  }
  return buckets
}

export function dashboardData(tasks: TaskWithSubtasks[], habits: HabitView[], settings: Settings, now: string) {
  const today = localDate(settings.timezone, now)
  const end = addDays(today, 6)
  const active = tasks.filter((task) => !task.deleted && task.status !== 'completed')
  const actionable = active.filter((task) => {
    const date = displayedDue(task, settings.timezone).date
    return !date || date <= end
  })
  const overdue = active.filter((task) => isOverdue(task, settings.timezone, now))
  const todayTasks = active.filter((task) => displayedDue(task, settings.timezone).date === today)
    .sort((a, b) => (displayedDue(a, settings.timezone).time || '99:99').localeCompare(displayedDue(b, settings.timezone).time || '99:99'))
  const reminders = active.filter((task) => task.reminder?.state === 'pending' && localDate(settings.timezone, task.reminder.scheduledAt) <= end)
    .sort((a, b) => Temporal.Instant.compare(a.reminder!.scheduledAt, b.reminder!.scheduledAt))
  const todayHabits = habits.filter((view) => view.habit.status === 'active' && view.today)
    .sort((a, b) => a.habit.name.localeCompare(b.habit.name))
  const schedule: ScheduleItem[] = []
  for (const task of todayTasks) {
    if (task.dueTime) schedule.push({ id: task.id, title: task.title, kind: 'task', instant: dueInstant(task).toString() })
  }
  for (const task of reminders) {
    if (localDate(settings.timezone, task.reminder!.scheduledAt) === today) {
      schedule.push({ id: task.id, title: task.title, kind: 'reminder', instant: task.reminder!.scheduledAt })
    }
  }
  schedule.sort((a, b) => Temporal.Instant.compare(a.instant, b.instant))
  return { today, end, actionable, overdue, todayTasks, reminders, todayHabits, schedule }
}

export function activityBuckets(tasks: TaskWithSubtasks[], habits: HabitView[], settings: Settings, now: string) {
  const today = localDate(settings.timezone, now)
  const completionDates = tasks
    .filter((task) => !task.deleted && task.status === 'completed' && task.completedAt)
    .map((task) => localDate(settings.timezone, task.completedAt!))
  const habitDates = habits.flatMap((view) => view.days.filter((day) => day.complete).map((day) => day.date))
  const bucket = (start: string, end: string): ActivityBucket => ({
    start, end,
    tasks: completionDates.filter((date) => date >= start && date <= end).length,
    habits: habitDates.filter((date) => date >= start && date <= end).length,
  })
  const days = calendarDates(addDays(today, -6), 7).map((date) => bucket(date, date))
  const week = startOfWeek(today, settings.weekStartsOn)
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const start = addDays(week, (index - 7) * 7)
    return bucket(start, start === week ? today : addDays(start, 6))
  })
  const month = Temporal.PlainDate.from(today).with({ day: 1 })
  const months = Array.from({ length: 6 }, (_, index) => {
    const start = month.subtract({ months: 5 - index })
    const end = index === 5 ? today : start.add({ months: 1 }).subtract({ days: 1 }).toString()
    return bucket(start.toString(), end)
  })
  return { days, weeks, months }
}
