import { Temporal } from '@js-temporal/polyfill'
import type { Database, Settings } from './database'
import { newId } from './ids'
import { addDays, localDate, validDate } from './task-date'
import type { Habit, HabitDay, HabitDayRecord, HabitDraft, HabitEntry, HabitPeriod, HabitSchedule, HabitStatus, HabitView } from './habit-types'

function validate(draft: HabitDraft): HabitDraft {
  const name = draft.name.trim()
  if (!name) throw new Error('Give your habit a name.')
  if (!validDate(draft.startDate)) throw new Error('Choose a valid start date.')
  if (draft.durationDays !== null && (!Number.isSafeInteger(draft.durationDays) || draft.durationDays < 1 || draft.durationDays > 36500)) {
    throw new Error('Duration must be between 1 and 36,500 calendar days.')
  }
  if (draft.durationDays !== null && !validDate(addDays(draft.startDate, draft.durationDays - 1))) throw new Error('The end date is outside the supported range.')
  if (!['daily', 'weekly', 'weekdays', 'interval'].includes(draft.frequency)) throw new Error('Choose a valid schedule.')
  if (!Number.isSafeInteger(draft.intervalDays) || draft.intervalDays < 1 || draft.intervalDays > 3650) throw new Error('Interval must be between 1 and 3,650 days.')
  if (!Number.isSafeInteger(draft.weeklyTarget) || draft.weeklyTarget < 1 || draft.weeklyTarget > 7) throw new Error('Choose between 1 and 7 days per week.')
  if (!draft.weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) ||
      (draft.frequency === 'weekdays' && !draft.weekdays.length)) throw new Error('Choose at least one valid weekday.')
  if (!['check', 'amount'].includes(draft.goalType)) throw new Error('Choose a valid goal.')
  if (draft.goalType === 'amount' && (!Number.isFinite(draft.targetAmount) || draft.targetAmount <= 0)) throw new Error('The daily amount must be greater than zero.')
  if (draft.goalType === 'amount' && !draft.unit.trim()) throw new Error('Add a unit for your daily amount.')
  return {
    name, description: draft.description.trim(), startDate: draft.startDate, durationDays: draft.durationDays,
    frequency: draft.frequency, intervalDays: draft.intervalDays, weeklyTarget: draft.weeklyTarget,
    goalType: draft.goalType, weekdays: [...new Set(draft.weekdays)].sort((a, b) => a - b),
    targetAmount: draft.goalType === 'check' ? 1 : draft.targetAmount,
    unit: draft.goalType === 'check' ? '' : draft.unit.trim(),
  }
}

function endDate(draft: HabitDraft): string | null {
  return draft.durationDays === null ? null : addDays(draft.startDate, draft.durationDays - 1)
}

function scheduled(draft: HabitDraft, date: string): boolean {
  if (date < draft.startDate) return false
  const day = Temporal.PlainDate.from(date)
  if (draft.frequency === 'weekdays') return draft.weekdays.includes(day.dayOfWeek)
  if (draft.frequency === 'interval') return Temporal.PlainDate.from(draft.startDate).until(day).days % draft.intervalDays === 0
  return true
}

function scheduleFor(habitId: string, draft: HabitDraft, from: string): HabitSchedule {
  return { id: newId(), habitId, draft, from, through: null, reconciledThrough: null }
}

function dayId(habitId: string, date: string): string {
  return `${habitId}:${date}`
}

async function reconcile(db: Database, today: string): Promise<void> {
  let more = true
  while (more) {
    more = false
    let remaining = 366
    const tx = db.transaction(['habitSchedules', 'habitDays'], 'readwrite')
    const schedules = await tx.objectStore('habitSchedules').getAll()
    for (const schedule of schedules) {
      let date = schedule.reconciledThrough ? addDays(schedule.reconciledThrough, 1) : schedule.from
      const end = [today, schedule.through, endDate(schedule.draft)].filter((value): value is string => value !== null).sort()[0]!
      if (date > end) continue
      if (remaining === 0) {
        more = true
        break
      }
      let last = date
      while (date <= end && remaining > 0) {
        if (scheduled(schedule.draft, date)) {
          const record: HabitDayRecord = {
            id: dayId(schedule.habitId, date), habitId: schedule.habitId, scheduleId: schedule.id, date,
            goalType: schedule.draft.goalType, targetAmount: schedule.draft.targetAmount, unit: schedule.draft.unit,
          }
          await tx.objectStore('habitDays').add(record)
        }
        last = date
        date = addDays(date, 1)
        remaining--
      }
      schedule.reconciledThrough = last
      await tx.objectStore('habitSchedules').put(schedule)
      if (date <= end) more = true
    }
    await tx.done
  }
}

export async function createHabit(db: Database, _settings: Settings, input: HabitDraft): Promise<void> {
  const draft = validate(input)
  const timestamp = new Date().toISOString()
  const habit: Habit = { ...draft, id: newId(), status: 'active', createdAt: timestamp, updatedAt: timestamp }
  const tx = db.transaction(['habits', 'habitSchedules'], 'readwrite')
  await tx.objectStore('habits').add(habit)
  await tx.objectStore('habitSchedules').add(scheduleFor(habit.id, draft, draft.startDate))
  await tx.done
}

async function closeSchedules(db: Database, habitId: string, today: string, mutate: (habit: Habit, firstAvailable: string) => { habit: Habit; next?: HabitSchedule; keepSchedules?: boolean }): Promise<void> {
  while (true) {
    const tx = db.transaction(['habits', 'habitSchedules', 'habitDays'], 'readwrite')
    const habits = tx.objectStore('habits')
    const habit = await habits.get(habitId)
    if (!habit) {
      await tx.done
      throw new Error('Habit not found.')
    }
    const schedules = tx.objectStore('habitSchedules')
    const existing = await schedules.index('by-habit').getAll(habitId)
    const pending = existing.some((schedule) => {
      const end = [today, schedule.through, endDate(schedule.draft)].filter((value): value is string => value !== null).sort()[0]!
      return schedule.from <= end && (!schedule.reconciledThrough || schedule.reconciledThrough < end)
    })
    if (pending) {
      await tx.done
      await reconcile(db, today)
      continue
    }
    const days = await tx.objectStore('habitDays').index('by-habit').getAll(habitId)
    const lastDay = days.reduce((latest, day) => day.date > latest ? day.date : latest, '')
    const cutoff = lastDay > today ? lastDay : today
    const firstAvailable = lastDay >= today ? addDays(lastDay, 1) : today
    const result = mutate(habit, firstAvailable)
    if (!result.keepSchedules) {
      for (const schedule of existing) {
        if (schedule.from > cutoff) await schedules.delete(schedule.id)
        else if (!schedule.through || schedule.through > cutoff) {
          schedule.through = cutoff
          await schedules.put(schedule)
        }
      }
    }
    await habits.put(result.habit)
    if (result.next) await schedules.add(result.next)
    await tx.done
    return
  }
}

export async function editHabit(db: Database, settings: Settings, habitId: string, input: HabitDraft): Promise<void> {
  const draft = validate(input)
  const today = localDate(settings.timezone)
  await reconcile(db, today)
  await closeSchedules(db, habitId, today, (habit, from) => {
    const updated = { ...habit, ...draft, updatedAt: new Date().toISOString() }
    const sameSchedule = habit.startDate === draft.startDate && habit.durationDays === draft.durationDays &&
      habit.frequency === draft.frequency && habit.intervalDays === draft.intervalDays &&
      habit.weeklyTarget === draft.weeklyTarget && habit.goalType === draft.goalType &&
      habit.targetAmount === draft.targetAmount && habit.unit === draft.unit &&
      habit.weekdays.join(',') === draft.weekdays.join(',')
    if (sameSchedule) return { habit: updated, keepSchedules: true }
    return {
      habit: updated,
      next: habit.status === 'active' ? scheduleFor(habitId, draft, from > draft.startDate ? from : draft.startDate) : undefined,
    }
  })
}

export async function setHabitStatus(db: Database, settings: Settings, habitId: string, status: HabitStatus): Promise<void> {
  if (!['active', 'paused', 'archived'].includes(status)) throw new Error('Choose a valid habit status.')
  const today = localDate(settings.timezone)
  await reconcile(db, today)
  await closeSchedules(db, habitId, today, (habit, from) => {
    if (habit.status === status) throw new Error(`Habit is already ${status}.`)
    return {
      habit: { ...habit, status, updatedAt: new Date().toISOString() },
      next: status === 'active' ? scheduleFor(habitId, habit, from > habit.startDate ? from : habit.startDate) : undefined,
    }
  })
}

export async function deleteHabit(db: Database, habitId: string): Promise<void> {
  const tx = db.transaction(['habits', 'habitSchedules', 'habitDays', 'habitEntries'], 'readwrite')
  if (!await tx.objectStore('habits').get(habitId)) {
    await tx.done
    throw new Error('Habit not found.')
  }
  for (const name of ['habitSchedules', 'habitDays', 'habitEntries'] as const) {
    const store = tx.objectStore(name)
    const keys = await store.index('by-habit').getAllKeys(habitId)
    for (const key of keys) await store.delete(key)
  }
  await tx.objectStore('habits').delete(habitId)
  await tx.done
}

function addAmounts(current: number, amount: number): number {
  function parts(value: number): { digits: bigint; exponent: number } {
    const [mantissa = '', exponent = '0'] = value.toString().split('e')
    const [whole = '', fraction = ''] = mantissa.split('.')
    return { digits: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length }
  }
  const a = parts(current)
  const b = parts(amount)
  const exponent = Math.min(a.exponent, b.exponent)
  const sum = a.digits * 10n ** BigInt(a.exponent - exponent) + b.digits * 10n ** BigInt(b.exponent - exponent)
  return Number(`${sum}e${exponent}`)
}

async function writeHabitProgress(db: Database, settings: Settings, habitId: string, date: string, value: number, mode: 'set' | 'add'): Promise<void> {
  const today = localDate(settings.timezone)
  if (!validDate(date) || date > today) throw new Error('Choose a scheduled day that is not in the future.')
  if (!Number.isFinite(value) || value < 0 || (mode === 'add' && value === 0)) throw new Error(mode === 'add' ? 'Enter a positive amount to add.' : 'Progress must be a non-negative number.')
  await reconcile(db, today)
  const tx = db.transaction(['habits', 'habitDays', 'habitEntries'], 'readwrite')
  const habit = await tx.objectStore('habits').get(habitId)
  const day = await tx.objectStore('habitDays').get(dayId(habitId, date))
  if (!habit || habit.status !== 'active' || !day || (day.goalType === 'check' && (mode === 'add' || (value !== 0 && value !== 1)))) {
    await tx.done
    throw new Error('This habit is not active or that day is not scheduled.')
  }
  const entries = tx.objectStore('habitEntries')
  const previous = mode === 'add' ? (await entries.get(day.id))?.value ?? 0 : 0
  if (day.goalType === 'amount' && mode === 'set' && value > day.targetAmount) {
    await tx.done
    throw new Error('The total cannot exceed this day’s target.')
  }
  if (mode === 'add' && previous >= day.targetAmount) {
    await tx.done
    throw new Error('This day’s goal is already complete.')
  }
  const total = mode === 'add' ? Math.min(addAmounts(previous, value), day.targetAmount) : value
  if (!Number.isFinite(total) || (mode === 'add' && total <= previous)) {
    await tx.done
    throw new Error('The amount cannot be added to this total.')
  }
  const entry: HabitEntry = { id: day.id, habitId, date, value: total, updatedAt: new Date().toISOString() }
  await entries.put(entry)
  await tx.done
}

export async function setHabitProgress(db: Database, settings: Settings, habitId: string, date: string, value: number): Promise<void> {
  await writeHabitProgress(db, settings, habitId, date, value, 'set')
}

export async function addHabitProgress(db: Database, settings: Settings, habitId: string, date: string, amount: number): Promise<void> {
  await writeHabitProgress(db, settings, habitId, date, amount, 'add')
}

function weekStart(date: string, start: Settings['weekStartsOn']): string {
  const day = Temporal.PlainDate.from(date)
  const offset = start === 'monday' ? day.dayOfWeek - 1 : day.dayOfWeek % 7
  return day.subtract({ days: offset }).toString()
}

function percent(periods: HabitPeriod[], from: string, through: string): number | null {
  const eligible = periods.filter((period) => period.eligible && period.endDate >= from && period.endDate <= through)
  return eligible.length ? Math.round(100 * eligible.filter((period) => period.complete).length / eligible.length) : null
}

export async function listHabitViews(db: Database, settings: Settings): Promise<HabitView[]> {
  const today = localDate(settings.timezone)
  await reconcile(db, today)
  const tx = db.transaction(['habits', 'habitSchedules', 'habitDays', 'habitEntries'])
  const [habits, schedules, records, entries] = await Promise.all([
    tx.objectStore('habits').getAll(), tx.objectStore('habitSchedules').getAll(),
    tx.objectStore('habitDays').getAll(), tx.objectStore('habitEntries').getAll(),
  ])
  await tx.done
  const scheduleMap = new Map(schedules.map((schedule) => [schedule.id, schedule]))
  const entryMap = new Map(entries.map((entry) => [entry.id, entry]))
  return habits.map((habit) => {
    const habitRecords = records.filter((record) => record.habitId === habit.id && record.date <= today).sort((a, b) => a.date.localeCompare(b.date))
    const days: HabitDay[] = habitRecords.map((record) => {
      const value = entryMap.get(record.id)?.value ?? 0
      const schedule = scheduleMap.get(record.scheduleId)
      if (!schedule) throw new Error('A habit schedule is missing; its history cannot be displayed.')
      return { date: record.date, value, targetAmount: record.targetAmount, unit: record.unit, goalType: record.goalType, frequency: schedule.draft.frequency, complete: value >= record.targetAmount }
    })
    const grouped = new Map<string, { period: HabitPeriod; days: HabitDay[] }>()
    habitRecords.forEach((record, index) => {
      const schedule = scheduleMap.get(record.scheduleId)
      if (!schedule) throw new Error('A habit schedule is missing; its history cannot be displayed.')
      const weekly = schedule.draft.frequency === 'weekly'
      const start = weekly ? weekStart(record.date, settings.weekStartsOn) : record.date
      const key = `${record.scheduleId}:${start}`
      let group = grouped.get(key)
      if (!group) {
        const periodStart = weekly && start < schedule.from ? schedule.from : start
        let periodEnd = weekly ? addDays(start, 6) : start
        for (const limit of [schedule.through, endDate(schedule.draft)]) if (limit && limit < periodEnd) periodEnd = limit
        const available = Temporal.PlainDate.from(periodStart).until(Temporal.PlainDate.from(periodEnd)).days + 1
        group = { period: { startDate: periodStart, endDate: periodEnd, target: weekly ? Math.min(schedule.draft.weeklyTarget, available) : 1, completed: 0, complete: false, eligible: false }, days: [] }
        grouped.set(key, group)
      }
      group.days.push(days[index]!)
    })
    const periods = Array.from(grouped.values(), ({ period, days: periodDays }) => {
      const completed = periodDays.filter((day) => day.complete).length
      const complete = completed >= period.target
      return { ...period, completed, complete, eligible: complete || period.endDate < today }
    }).sort((a, b) => a.startDate.localeCompare(b.startDate))
    let streak = 0
    let longestStreak = 0
    for (const period of periods.filter((item) => item.eligible)) {
      streak = period.complete ? streak + 1 : 0
      longestStreak = Math.max(longestStreak, streak)
    }
    const week = weekStart(today, settings.weekStartsOn)
    const month = Temporal.PlainDate.from(today).with({ day: 1 }).toString()
    return {
      habit, today: habit.status === 'active' ? days.find((day) => day.date === today) ?? null : null,
      days, periods, currentStreak: streak, longestStreak,
      weeklyPercent: percent(periods, week, addDays(week, 6)),
      monthlyPercent: percent(periods, month, Temporal.PlainDate.from(month).add({ months: 1 }).subtract({ days: 1 }).toString()),
    }
  })
}
