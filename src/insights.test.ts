import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type Settings } from './database'
import type { HabitView } from './habit-types'
import { createHabit, listHabitViews, setHabitProgress } from './habits'
import { activityBuckets, dashboardData, overdueAging, weeklyTaskInsights } from './insights'
import { createTask, listTasks, reconcileTasks, updateTask } from './tasks'
import type { TaskWithSubtasks } from './task-types'

const settings: Settings = { id: 'settings', timezone: 'Asia/Kolkata', theme: 'light', weekStartsOn: 'monday' }
const now = '2026-11-27T18:45:00Z'

afterEach(async () => {
  vi.useRealTimers()
  await deleteDB('life-dashboard')
})

function task(overrides: Partial<TaskWithSubtasks>): TaskWithSubtasks {
  return {
    id: 'task', title: 'Task', description: '', dueDate: '', dueTime: '', timezone: 'UTC',
    priority: 'medium', status: 'todo', categoryId: '', category: '', tagIds: [], tags: [],
    createdAt: now, updatedAt: now, completedAt: null, overridden: false, deleted: false, subtasks: [],
    ...overrides,
  }
}

function habit(status: HabitView['habit']['status']): HabitView {
  return {
    habit: { id: status, name: status, description: '', startDate: '2026-11-27', durationDays: null, frequency: 'daily',
      weekdays: [], intervalDays: 2, weeklyTarget: 1, goalType: 'check', targetAmount: 1, unit: '', status, createdAt: now, updatedAt: now },
    today: null,
    days: [{ date: '2026-11-28', value: 1, targetAmount: 1, unit: '', goalType: 'check', frequency: 'daily', complete: true }],
    periods: [], currentStreak: 1, longestStreak: 1, weeklyPercent: null, monthlyPercent: null,
  }
}

describe('dashboard and analytics', () => {
  it('counts undated, overdue and the next seven local calendar days without counting later recurring occurrences', () => {
    const records = [
      task({ id: 'undated' }), task({ id: 'old', dueDate: '2026-11-26' }),
      task({ id: 'today', dueDate: '2026-11-28' }), task({ id: 'last-day', dueDate: '2026-12-04' }),
      task({ id: 'later', dueDate: '2026-12-05', seriesId: 'series' }),
      task({ id: 'completed', status: 'completed', completedAt: now }),
      task({ id: 'deleted', deleted: true }),
    ]
    const data = dashboardData(records, [], settings, now)
    expect(data.today).toBe('2026-11-28')
    expect(data.actionable.map((item) => item.id)).toEqual(['undated', 'old', 'today', 'last-day'])
    expect(data.overdue.map((item) => item.id)).toEqual(['old'])
    expect(data.todayTasks.map((item) => item.id)).toEqual(['today'])
  })

  it('includes missed reminders and orders today’s timed tasks and reminders by instant', () => {
    const records = [
      task({ id: 'due', dueDate: '2026-11-28', dueTime: '02:00', timezone: 'Asia/Kolkata' }),
      task({ id: 'reminder', reminder: { scheduledAt: '2026-11-27T19:00:00Z', state: 'pending', notifiedAt: null } }),
      task({ id: 'missed', reminder: { scheduledAt: '2026-11-26T19:00:00Z', state: 'pending', notifiedAt: null } }),
      task({ id: 'dismissed', reminder: { scheduledAt: now, state: 'dismissed', notifiedAt: null } }),
      task({ id: 'later', reminder: { scheduledAt: '2026-12-05T00:00:00Z', state: 'pending', notifiedAt: null } }),
    ]
    const data = dashboardData(records, [], settings, now)
    expect(data.reminders.map((item) => item.id)).toEqual(['missed', 'reminder'])
    expect(data.schedule.map((item) => item.id)).toEqual(['reminder', 'due'])
  })

  it('groups current completions in the configured zone and preserves archived habit activity', () => {
    const records = [
      task({ id: 'done', status: 'completed', completedAt: '2026-11-27T20:00:00Z' }),
      task({ id: 'prior', status: 'completed', completedAt: '2026-11-22T12:00:00Z' }),
      task({ id: 'reopened', status: 'todo', completedAt: null }),
      task({ id: 'deleted', status: 'completed', completedAt: now, deleted: true }),
    ]
    const result = activityBuckets(records, [habit('archived')], settings, now)
    expect(result.days.at(-1)).toMatchObject({ start: '2026-11-28', tasks: 1, habits: 1 })
    expect(result.weeks.at(-1)).toMatchObject({ start: '2026-11-23', end: '2026-11-28', tasks: 1, habits: 1 })
    expect(result.weeks.at(-2)?.tasks).toBe(1)
    expect(result.months.at(-1)).toMatchObject({ start: '2026-11-01', end: '2026-11-28', tasks: 2 })
    expect(activityBuckets(records, [], { ...settings, weekStartsOn: 'sunday' }, now).weeks.at(-1)?.start).toBe('2026-11-22')
  })

  it('counts completed tasks by tag within the current local week', () => {
    const records = [
      task({ id: 'multi', status: 'completed', completedAt: '2026-11-27T18:35:00Z', tagIds: ['work', 'home'], tags: ['Work', 'Home'] }),
      task({ id: 'work', status: 'completed', completedAt: '2026-11-23T00:00:00Z', tagIds: ['work'], tags: ['work'] }),
      task({ id: 'untagged', status: 'completed', completedAt: now }),
      task({ id: 'prior', status: 'completed', completedAt: '2026-11-22T12:00:00Z', tagIds: ['old'], tags: ['Old'] }),
      task({ id: 'future', status: 'completed', completedAt: '2026-11-29T12:00:00Z' }),
      task({ id: 'deleted', status: 'completed', completedAt: now, deleted: true }),
      task({ id: 'reopened', status: 'todo' }),
    ]
    const result = weeklyTaskInsights(records, settings, now)
    expect(result.completed.map((item) => item.id)).toEqual(['multi', 'work', 'untagged'])
    expect(result.tagCounts).toEqual([{ id: 'work', name: 'Work', count: 2 }, { id: 'home', name: 'Home', count: 1 }])
    expect(result.untagged).toBe(1)
    expect(weeklyTaskInsights(records, { ...settings, weekStartsOn: 'sunday' }, now).completed.map((item) => item.id))
      .toContain('prior')
  })

  it('groups currently overdue tasks by local calendar days without counting future or completed tasks', () => {
    const records = [
      task({ id: 'today', dueDate: '2026-11-27', dueTime: '18:40', timezone: 'UTC' }),
      task({ id: 'one', dueDate: '2026-11-27' }), task({ id: 'three', dueDate: '2026-11-25' }),
      task({ id: 'four', dueDate: '2026-11-24' }), task({ id: 'seven', dueDate: '2026-11-21' }),
      task({ id: 'eight', dueDate: '2026-11-20' }),
      task({ id: 'today-date-only', dueDate: '2026-11-28' }), task({ id: 'undated' }),
      task({ id: 'deleted', dueDate: '2026-11-20', deleted: true }),
      task({ id: 'completed', dueDate: '2026-11-20', status: 'completed', completedAt: now }),
    ]
    expect(overdueAging(records, settings, now)).toEqual([
      { label: 'Today', count: 1 }, { label: '1–3 days', count: 2 },
      { label: '4–7 days', count: 2 }, { label: '8+ days', count: 1 },
    ])
  })

  it('updates insights from persistent task and habit records, including reopening a recurring occurrence', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const db = await openDatabase()
    try {
      await createTask(db, { ...task({ dueDate: '2026-11-28' }), status: 'todo' }, 'daily', now)
      await reconcileTasks(db, now)
      await createHabit(db, settings, habit('active').habit)
      let views = await listHabitViews(db, settings)
      await setHabitProgress(db, settings, views[0]!.habit.id, '2026-11-28', 1)
      views = await listHabitViews(db, settings)
      const tasks = await listTasks(db)
      expect(dashboardData(tasks, views, settings, now).actionable).toHaveLength(7)
      expect(dashboardData(tasks, views, settings, now).todayHabits[0]?.today?.complete).toBe(true)
      const occurrence = tasks.find((item) => item.dueDate === '2026-11-28')!
      await updateTask(db, occurrence.id, { ...occurrence, status: 'completed' }, now)
      expect(activityBuckets(await listTasks(db), views, settings, now).days.at(-1)?.tasks).toBe(1)
      await updateTask(db, occurrence.id, { ...occurrence, status: 'todo' }, now)
      expect(activityBuckets(await listTasks(db), views, settings, now).days.at(-1)?.tasks).toBe(0)
    } finally {
      db.close()
    }
  })
})
