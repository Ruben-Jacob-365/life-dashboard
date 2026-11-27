import { describe, expect, it } from 'vitest'
import { habitDayFraction, summarizeHabitDays } from './habit-calendar'
import type { HabitDay } from './habit-types'

function day(overrides: Partial<HabitDay> = {}): HabitDay {
  return { date: '2026-03-02', value: 0, targetAmount: 1, unit: '', goalType: 'check', frequency: 'daily', complete: false, ...overrides }
}

describe('habit calendar progress', () => {
  it('counts completed scheduled days while excluding inactive weekly opportunities', () => {
    const summaries = summarizeHabitDays([
      { days: [day({ value: 1, complete: true })] },
      { days: [day({ goalType: 'amount', value: 0.5, targetAmount: 2, frequency: 'weekly' })] },
      { days: [day({ frequency: 'weekly' })] },
      { days: [day({ date: '2026-03-03', frequency: 'weekdays' })] },
    ])
    expect(summaries.get('2026-03-02')).toEqual({ completed: 1, total: 2 })
    expect(summaries.get('2026-03-03')).toEqual({ completed: 0, total: 1 })
    expect(summaries.has('2026-03-04')).toBe(false)
  })

  it('shows partial and completed progress, including legacy values above target', () => {
    expect(habitDayFraction(undefined)).toBeNull()
    expect(habitDayFraction(day())).toBe(0)
    expect(habitDayFraction(day({ value: 0.25, targetAmount: 1 }))).toBe(0.25)
    expect(habitDayFraction(day({ value: 4, targetAmount: 3, complete: true }))).toBe(1)
  })
})
