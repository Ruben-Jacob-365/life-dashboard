import 'fake-indexeddb/auto'
import { deleteDB, openDB } from 'idb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type Settings } from './database'
import { addHabitProgress, createHabit, deleteHabit, editHabit, listHabitViews, setHabitProgress, setHabitStatus } from './habits'
import type { HabitDraft } from './habit-types'

const settings: Settings = { id: 'settings', timezone: 'UTC', theme: 'light', weekStartsOn: 'monday' }

function draft(overrides: Partial<HabitDraft> = {}): HabitDraft {
  return {
    name: 'Read', description: '', startDate: '2026-03-02', durationDays: null,
    frequency: 'daily', weekdays: [], intervalDays: 2, weeklyTarget: 3,
    goalType: 'check', targetAmount: 1, unit: '', ...overrides,
  }
}

function clock(date: string) {
  vi.setSystemTime(new Date(`${date}T12:00:00Z`))
}

afterEach(async () => {
  vi.useRealTimers()
  await deleteDB('life-dashboard')
})

describe('habit persistence and scheduling', () => {
  it('migrates version 4 without losing existing data', async () => {
    const old = await openDB('life-dashboard', 4, {
      upgrade(db) {
        db.createObjectStore('settings', { keyPath: 'id' })
        db.createObjectStore('tasks', { keyPath: 'id' })
        db.createObjectStore('taskSeries', { keyPath: 'id' })
      },
    })
    await old.put('settings', settings)
    old.close()
    const db = await openDatabase()
    expect(await db.get('settings', 'settings')).toEqual(settings)
    expect(db.objectStoreNames.contains('habitDays')).toBe(true)
    db.close()
  })

  it('uses inclusive calendar-day duration and preserves scheduled gaps', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    await createHabit(db, settings, draft({ durationDays: 4, frequency: 'weekdays', weekdays: [1, 3] }))
    clock('2026-03-07')
    const view = (await listHabitViews(db, settings))[0]!
    expect(view.days.map((day) => day.date)).toEqual(['2026-03-02', '2026-03-04'])
    expect(view.today).toBeNull()
    expect(view.periods).toHaveLength(2)
    db.close()
  })

  it('records a weekly goal as distinct successful days with per-day amount targets', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    await createHabit(db, settings, draft({ frequency: 'weekly', weeklyTarget: 2, goalType: 'amount', targetAmount: 10, unit: 'pages' }))
    const id = (await listHabitViews(db, settings))[0]!.habit.id
    await setHabitProgress(db, settings, id, '2026-03-02', 10)
    let view = (await listHabitViews(db, settings))[0]!
    expect(view.periods[0]).toMatchObject({ completed: 1, target: 2, complete: false, eligible: false })
    expect(view.weeklyPercent).toBeNull()
    clock('2026-03-03')
    await setHabitProgress(db, settings, id, '2026-03-03', 10)
    view = (await listHabitViews(db, settings))[0]!
    expect(view.periods[0]).toMatchObject({ completed: 2, target: 2, complete: true, eligible: true })
    expect(view.currentStreak).toBe(1)
    expect(view.weeklyPercent).toBe(100)
    db.close()
  })

  it('adds amounts to the selected day while retaining exact decimal totals and corrections', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    await createHabit(db, settings, draft({ goalType: 'amount', targetAmount: 2, unit: 'glasses' }))
    const id = (await listHabitViews(db, settings))[0]!.habit.id
    await addHabitProgress(db, settings, id, '2026-03-02', 1)
    await addHabitProgress(db, settings, id, '2026-03-02', 1)
    await expect(addHabitProgress(db, settings, id, '2026-03-02', 1)).rejects.toThrow('already complete')
    expect((await listHabitViews(db, settings))[0]!.today).toMatchObject({ value: 2, complete: true })
    await setHabitProgress(db, settings, id, '2026-03-02', 0.1)
    await addHabitProgress(db, settings, id, '2026-03-02', 0.2)
    expect((await listHabitViews(db, settings))[0]!.today).toMatchObject({ value: 0.3, complete: false })
    clock('2026-03-03')
    await addHabitProgress(db, settings, id, '2026-03-03', 2)
    expect((await listHabitViews(db, settings))[0]!.days.map((day) => day.value)).toEqual([0.3, 2])
    await expect(addHabitProgress(db, settings, id, '2026-03-03', 0)).rejects.toThrow('positive')
    await expect(addHabitProgress(db, settings, id, '2026-03-04', 1)).rejects.toThrow()
    await expect(setHabitProgress(db, settings, id, '2026-03-03', 3)).rejects.toThrow('cannot exceed')
    await setHabitStatus(db, settings, id, 'paused')
    await expect(addHabitProgress(db, settings, id, '2026-03-03', 1)).rejects.toThrow()
    db.close()
  })

  it('adds concurrently across tabs without losing progress and rejects check-off increments', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const first = await openDatabase()
    const second = await openDatabase()
    await createHabit(first, settings, draft({ name: 'Amount', goalType: 'amount', targetAmount: 20, unit: 'pages' }))
    await createHabit(first, settings, draft({ name: 'Check' }))
    const views = await listHabitViews(first, settings)
    const amountId = views.find((view) => view.habit.name === 'Amount')!.habit.id
    const checkId = views.find((view) => view.habit.name === 'Check')!.habit.id
    await Promise.all(Array.from({ length: 10 }, (_, index) =>
      addHabitProgress(index % 2 ? first : second, settings, amountId, '2026-03-02', 1)))
    expect((await listHabitViews(first, settings)).find((view) => view.habit.id === amountId)!.today?.value).toBe(10)
    await expect(addHabitProgress(first, settings, checkId, '2026-03-02', 1)).rejects.toThrow()
    first.close()
    second.close()
  })

  it('caps additions at the saved daily target and preserves legacy over-target history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const first = await openDatabase()
    const second = await openDatabase()
    await createHabit(first, settings, draft({ goalType: 'amount', targetAmount: 2.5, unit: 'glasses' }))
    const id = (await listHabitViews(first, settings))[0]!.habit.id
    await setHabitProgress(first, settings, id, '2026-03-02', 2)
    const attempts = await Promise.allSettled([
      addHabitProgress(first, settings, id, '2026-03-02', 1),
      addHabitProgress(second, settings, id, '2026-03-02', 1),
    ])
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1)
    expect((await listHabitViews(first, settings))[0]!.today).toMatchObject({ value: 2.5, complete: true })
    await first.put('habitEntries', { id: `${id}:2026-03-02`, habitId: id, date: '2026-03-02', value: 4, updatedAt: new Date().toISOString() })
    expect((await listHabitViews(first, settings))[0]!.today).toMatchObject({ value: 4, complete: true })
    await expect(addHabitProgress(first, settings, id, '2026-03-02', 1)).rejects.toThrow('already complete')
    await setHabitProgress(first, settings, id, '2026-03-02', 1)
    await addHabitProgress(first, settings, id, '2026-03-02', 10)
    expect((await listHabitViews(first, settings))[0]!.today?.value).toBe(2.5)
    first.close()
    second.close()
  })

  it('permanently deletes only the selected habit and all of its history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    await createHabit(db, settings, draft({ name: 'Delete' }))
    await createHabit(db, settings, draft({ name: 'Keep' }))
    const views = await listHabitViews(db, settings)
    const deleted = views.find((view) => view.habit.name === 'Delete')!.habit.id
    const kept = views.find((view) => view.habit.name === 'Keep')!.habit.id
    await setHabitProgress(db, settings, deleted, '2026-03-02', 1)
    await setHabitProgress(db, settings, kept, '2026-03-02', 1)
    await editHabit(db, settings, deleted, draft({ name: 'Delete', frequency: 'weekly' }))
    await setHabitStatus(db, settings, deleted, 'archived')
    await deleteHabit(db, deleted)
    for (const store of ['habitSchedules', 'habitDays', 'habitEntries'] as const) {
      expect(await db.getAllFromIndex(store, 'by-habit', deleted)).toHaveLength(0)
      expect((await db.getAllFromIndex(store, 'by-habit', kept)).length).toBeGreaterThan(0)
    }
    expect((await listHabitViews(db, settings)).map((view) => view.habit.name)).toEqual(['Keep'])
    await expect(deleteHabit(db, deleted)).rejects.toThrow('not found')
    db.close()
  })

  it('preserves previous goals and progress after edits and pause, with a fixed end date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    const original = draft({ durationDays: 4 })
    await createHabit(db, settings, original)
    const id = (await listHabitViews(db, settings))[0]!.habit.id
    await setHabitProgress(db, settings, id, '2026-03-02', 1)
    await editHabit(db, settings, id, { ...original, goalType: 'amount', targetAmount: 10, unit: 'pages' })
    clock('2026-03-03')
    await setHabitProgress(db, settings, id, '2026-03-03', 5)
    await setHabitStatus(db, settings, id, 'paused')
    clock('2026-03-05')
    await setHabitStatus(db, settings, id, 'active')
    clock('2026-03-06')
    const view = (await listHabitViews(db, settings))[0]!
    expect(view.days).toMatchObject([
      { date: '2026-03-02', value: 1, goalType: 'check', complete: true },
      { date: '2026-03-03', value: 5, goalType: 'amount', targetAmount: 10, complete: false },
      { date: '2026-03-05', value: 0, goalType: 'amount', targetAmount: 10, complete: false },
    ])
    expect(view.today).toBeNull()
    await setHabitStatus(db, settings, id, 'archived')
    expect((await listHabitViews(db, settings))[0]!.days).toEqual(view.days)
    db.close()
  })

  it('handles missed periods, current unfinished periods and configured time zones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    await createHabit(db, settings, draft())
    const id = (await listHabitViews(db, settings))[0]!.habit.id
    await setHabitProgress(db, settings, id, '2026-03-02', 1)
    clock('2026-03-03')
    let view = (await listHabitViews(db, settings))[0]!
    expect(view.currentStreak).toBe(1)
    expect(view.weeklyPercent).toBe(100)
    clock('2026-03-04')
    view = (await listHabitViews(db, settings))[0]!
    expect(view.currentStreak).toBe(0)
    expect(view.longestStreak).toBe(1)
    expect(view.weeklyPercent).toBe(50)
    vi.setSystemTime(new Date('2026-03-04T23:30:00Z'))
    view = (await listHabitViews(db, { ...settings, timezone: 'Asia/Kolkata' }))[0]!
    expect(view.today?.date).toBe('2026-03-05')
    db.close()
  })

  it('reconciles once across tabs and rejects invalid progress', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const first = await openDatabase()
    const second = await openDatabase()
    await createHabit(first, settings, draft({ frequency: 'interval', intervalDays: 2 }))
    clock('2026-03-09')
    const [a, b] = await Promise.all([listHabitViews(first, settings), listHabitViews(second, settings)])
    expect(a[0]!.days).toEqual(b[0]!.days)
    expect(a[0]!.days.map((day) => day.date)).toEqual(['2026-03-02', '2026-03-04', '2026-03-06', '2026-03-08'])
    await expect(setHabitProgress(first, settings, a[0]!.habit.id, '2026-03-03', 1)).rejects.toThrow()
    expect(await first.count('habitDays')).toBe(4)
    first.close()
    second.close()
  })

  it('keeps schedule edits from concurrent tabs from creating duplicate days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-04')
    const first = await openDatabase()
    const second = await openDatabase()
    const original = draft({ frequency: 'weekdays', weekdays: [1] })
    await createHabit(first, settings, original)
    const id = (await listHabitViews(first, settings))[0]!.habit.id
    await Promise.all([
      editHabit(first, settings, id, { ...original, frequency: 'daily' }),
      editHabit(second, settings, id, { ...original, frequency: 'daily', goalType: 'amount', targetAmount: 2, unit: 'pages' }),
    ])
    const view = (await listHabitViews(first, settings))[0]!
    expect(view.days.filter((day) => day.date === '2026-03-04')).toHaveLength(1)
    expect(await first.count('habitDays')).toBe(view.days.length)
    first.close()
    second.close()
  })

  it('uses the configured week boundary and does not split a week for a name edit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-08')
    const db = await openDatabase()
    const original = draft({ startDate: '2026-03-08', frequency: 'weekly', weeklyTarget: 3 })
    await createHabit(db, settings, original)
    const id = (await listHabitViews(db, settings))[0]!.habit.id
    await setHabitProgress(db, settings, id, '2026-03-08', 1)
    await editHabit(db, settings, id, { ...original, name: 'Reading' })
    clock('2026-03-09')
    const monday = (await listHabitViews(db, settings))[0]!
    expect(monday.periods).toHaveLength(2)
    expect(monday.periods[0]).toMatchObject({ target: 1, complete: true })
    const sunday = (await listHabitViews(db, { ...settings, weekStartsOn: 'sunday' }))[0]!
    expect(sunday.periods).toHaveLength(1)
    expect(sunday.periods[0]).toMatchObject({ target: 3, completed: 1, complete: false })
    expect(await db.count('habitSchedules')).toBe(1)
    db.close()
  })

  it('preserves future-dated history if the configured time zone moves the local date backward', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    const ahead = { ...settings, timezone: 'Pacific/Kiritimati' }
    const original = draft({ startDate: '2026-03-03' })
    await createHabit(db, ahead, original)
    const id = (await listHabitViews(db, ahead))[0]!.habit.id
    await setHabitProgress(db, ahead, id, '2026-03-03', 1)
    await editHabit(db, settings, id, { ...original, goalType: 'amount', targetAmount: 5, unit: 'pages' })
    clock('2026-03-03')
    expect((await listHabitViews(db, settings))[0]!.today).toMatchObject({ goalType: 'check', complete: true })
    clock('2026-03-04')
    expect((await listHabitViews(db, settings))[0]!.today).toMatchObject({ goalType: 'amount', targetAmount: 5 })
    db.close()
  })

  it('reconciles long gaps in batches without losing occurrences', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    clock('2026-03-02')
    const db = await openDatabase()
    await createHabit(db, settings, draft({ startDate: '2024-01-01' }))
    const view = (await listHabitViews(db, settings))[0]!
    expect(view.days[0]!.date).toBe('2024-01-01')
    expect(view.days.at(-1)!.date).toBe('2026-03-02')
    expect(await db.count('habitDays')).toBe(view.days.length)
    expect(view.days.length).toBeGreaterThan(730)
    db.close()
  })
})
