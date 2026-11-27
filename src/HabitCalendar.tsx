import { Temporal } from '@js-temporal/polyfill'
import { useState } from 'react'
import { calendarDates, calendarRange, startOfWeek } from './calendar'
import type { Settings } from './database'
import { habitDayFraction, summarizeHabitDays } from './habit-calendar'
import type { HabitDay, HabitView } from './habit-types'
import { Icon } from './Icon'
import { addDays } from './task-date'

function fullDate(date: string): string {
  return Temporal.PlainDate.from(date).toLocaleString(undefined, { dateStyle: 'full' })
}

function dayDescription(day: HabitDay | undefined): string {
  if (!day) return 'no scheduled entry'
  if (day.frequency === 'weekly' && day.value === 0) return 'no activity recorded for this optional weekly day'
  if (day.goalType === 'check') return day.complete ? 'complete' : 'not complete'
  return `${day.value} of ${day.targetAmount} ${day.unit}${day.complete ? ', complete' : ''}`
}

export function HabitProgressRing({ fraction, text, small = false }: { fraction: number | null; text?: string; small?: boolean }) {
  const complete = fraction !== null && fraction >= 1
  return <span className={`habit-ring${complete ? ' complete' : ''}${fraction === null ? ' empty' : ''}${small ? ' small' : ''}`} aria-hidden="true">
    <svg viewBox="0 0 36 36">
      <circle className="habit-ring-track" cx="18" cy="18" r="15" />
      {fraction !== null && fraction > 0 && !complete && <circle className="habit-ring-progress" cx="18" cy="18" r="15" pathLength="100"
        strokeDasharray={`${Math.max(0, Math.min(1, fraction)) * 100} 100`} transform="rotate(-90 18 18)" />}
    </svg>
    <span className="habit-ring-label">{text ?? (complete ? <Icon name="check" /> : null)}</span>
  </span>
}

export function HabitWeek({ habits, settings, today, date, onDateChange }: {
  habits: HabitView[]; settings: Settings; today: string; date: string; onDateChange: (date: string) => void
}) {
  const [mode, setMode] = useState<'week' | 'month'>('week')
  const start = startOfWeek(date, settings.weekStartsOn)
  const currentWeek = startOfWeek(today, settings.weekStartsOn)
  const range = calendarRange(date, mode, settings.weekStartsOn)
  const nextDisabled = mode === 'week' ? start >= currentWeek : date.slice(0, 7) >= today.slice(0, 7)
  const current = Temporal.PlainDate.from(date)
  const summaries = summarizeHabitDays(habits)
  function move(direction: number) {
    const next = mode === 'week' ? addDays(date, direction * 7) : current.add({ months: direction }).toString()
    onDateChange(next > today ? today : next)
  }
  return <section className="habit-week" aria-label="All habits calendar">
    <div className="habit-calendar-heading">
      <div><strong>{mode === 'week' ? 'Weekly overview' : current.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</strong><small>Completed habits by day</small></div>
      <div className="habit-calendar-navigation">
        <button type="button" aria-label={`Previous habit ${mode}`} onClick={() => move(-1)}>‹</button>
        <button type="button" onClick={() => onDateChange(today)}>Today</button>
        <button type="button" aria-label={`Next habit ${mode}`} disabled={nextDisabled} onClick={() => move(1)}>›</button>
      </div>
    </div>
    <div className="habit-calendar-modes" role="group" aria-label="All habits calendar view">
      {(['week', 'month'] as const).map((option) => <button key={option} type="button" aria-pressed={mode === option}
        className={mode === option ? 'selected' : ''} onClick={() => setMode(option)}>{option === 'week' ? 'Week' : 'Month'}</button>)}
    </div>
    <div className={mode === 'week' ? 'habit-week-grid' : 'habit-calendar-grid'}>
      {mode === 'month' && calendarDates(range.start, 7).map((day) => <span className="habit-calendar-weekday" key={`heading-${day}`}>
        {Temporal.PlainDate.from(day).toLocaleString(undefined, { weekday: 'short' })}
      </span>)}
      {calendarDates(range.start, mode === 'week' ? 7 : 42).map((day) => {
        const plain = Temporal.PlainDate.from(day)
        const summary = summaries.get(day)
        const future = day > today
        const fraction = summary ? summary.completed / summary.total : null
        const label = future ? 'future day' : summary ? `${summary.completed} of ${summary.total} habits completed` : 'no scheduled or recorded habits'
        return <button type="button" key={day} className={`${mode === 'week' ? 'habit-week-date' : 'habit-calendar-date'}${day === date ? ' selected' : ''}${mode === 'month' && day.slice(0, 7) !== date.slice(0, 7) ? ' outside' : ''}`} disabled={future}
          aria-label={`${fullDate(day)}: ${label}`} aria-pressed={day === date} onClick={() => onDateChange(day)}>
          {mode === 'week' && <><span>{plain.toLocaleString(undefined, { weekday: 'short' })}</span><strong>{plain.day}</strong></>}
          <HabitProgressRing fraction={fraction} text={mode === 'month' ? String(plain.day) : undefined} />
        </button>
      })}
    </div>
    <p className="habit-calendar-note">Weekly goals count on days with recorded activity. Archived history is included.</p>
  </section>
}

export function HabitCalendar({ view, settings, today, date, mode, onModeChange, onDateChange }: {
  view: HabitView; settings: Settings; today: string; date: string; mode: 'month' | 'week'
  onModeChange: (mode: 'month' | 'week') => void; onDateChange: (date: string) => void
}) {
  const range = calendarRange(date, mode, settings.weekStartsOn)
  const dates = calendarDates(range.start, mode === 'week' ? 7 : 42)
  const byDate = new Map(view.days.map((day) => [day.date, day]))
  const current = Temporal.PlainDate.from(date)
  const nextDisabled = mode === 'week'
    ? startOfWeek(date, settings.weekStartsOn) >= startOfWeek(today, settings.weekStartsOn)
    : date.slice(0, 7) >= today.slice(0, 7)
  function move(direction: number) {
    const next = mode === 'week' ? addDays(date, direction * 7) : current.add({ months: direction }).toString()
    onDateChange(next > today ? today : next)
  }
  return <section className="habit-calendar" aria-label={`${view.habit.name} calendar`}>
    <div className="habit-calendar-heading">
      <div><strong>{current.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</strong><small>Habit calendar</small></div>
      <div className="habit-calendar-navigation">
        <button type="button" aria-label="Previous habit calendar period" onClick={() => move(-1)}>‹</button>
        <button type="button" aria-label="Next habit calendar period" disabled={nextDisabled} onClick={() => move(1)}>›</button>
      </div>
    </div>
    <div className="habit-calendar-modes" role="group" aria-label="Habit calendar view">
      {(['week', 'month'] as const).map((option) => <button key={option} type="button" aria-pressed={mode === option}
        className={mode === option ? 'selected' : ''} onClick={() => onModeChange(option)}>{option === 'week' ? 'Week' : 'Month'}</button>)}
    </div>
    <div className="habit-calendar-grid">
      {calendarDates(range.start, 7).map((day) => <span className="habit-calendar-weekday" key={`heading-${day}`}>
        {Temporal.PlainDate.from(day).toLocaleString(undefined, { weekday: 'short' })}
      </span>)}
      {dates.map((day) => {
        const entry = byDate.get(day)
        const future = day > today
        return <button type="button" key={day} className={`habit-calendar-date${day === date ? ' selected' : ''}${mode === 'month' && day.slice(0, 7) !== date.slice(0, 7) ? ' outside' : ''}`}
          disabled={future} aria-pressed={day === date} aria-label={`${fullDate(day)}: ${future ? 'future day' : dayDescription(entry)}`}
          onClick={() => onDateChange(day)}>
          <HabitProgressRing fraction={habitDayFraction(entry)} text={String(Temporal.PlainDate.from(day).day)} />
        </button>
      })}
    </div>
  </section>
}
