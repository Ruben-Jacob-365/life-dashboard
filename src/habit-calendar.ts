import type { HabitDay } from './habit-types'

export interface HabitDaySummary {
  total: number
  completed: number
}

export function summarizeHabitDays(habits: ReadonlyArray<{ days: HabitDay[] }>): Map<string, HabitDaySummary> {
  const summaries = new Map<string, HabitDaySummary>()
  for (const habit of habits) {
    for (const day of habit.days) {
      if (day.frequency === 'weekly' && day.value === 0) continue
      const summary = summaries.get(day.date) ?? { total: 0, completed: 0 }
      summary.total++
      if (day.complete) summary.completed++
      summaries.set(day.date, summary)
    }
  }
  return summaries
}

export function habitDayFraction(day: HabitDay | undefined): number | null {
  if (!day) return null
  return Math.min(1, Math.max(0, day.value / day.targetAmount))
}
