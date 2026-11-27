export type HabitStatus = 'active' | 'paused' | 'archived'
export type HabitFrequency = 'daily' | 'weekly' | 'weekdays' | 'interval'

export interface HabitDraft {
  name: string
  description: string
  startDate: string
  durationDays: number | null
  frequency: HabitFrequency
  weekdays: number[]
  intervalDays: number
  weeklyTarget: number
  goalType: 'check' | 'amount'
  targetAmount: number
  unit: string
}

export interface Habit extends HabitDraft {
  id: string
  status: HabitStatus
  createdAt: string
  updatedAt: string
}

export interface HabitSchedule {
  id: string
  habitId: string
  draft: HabitDraft
  from: string
  through: string | null
  reconciledThrough: string | null
}

export interface HabitDayRecord {
  id: string
  habitId: string
  scheduleId: string
  date: string
  goalType: HabitDraft['goalType']
  targetAmount: number
  unit: string
}

export interface HabitEntry {
  id: string
  habitId: string
  date: string
  value: number
  updatedAt: string
}

export interface HabitDay {
  date: string
  value: number
  targetAmount: number
  unit: string
  goalType: HabitDraft['goalType']
  frequency: HabitFrequency
  complete: boolean
}

export interface HabitPeriod {
  startDate: string
  endDate: string
  target: number
  completed: number
  complete: boolean
  eligible: boolean
}

export interface HabitView {
  habit: Habit
  today: HabitDay | null
  days: HabitDay[]
  periods: HabitPeriod[]
  currentStreak: number
  longestStreak: number
  weeklyPercent: number | null
  monthlyPercent: number | null
}
