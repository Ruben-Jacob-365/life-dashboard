import { Temporal } from '@js-temporal/polyfill'
import { useEffect, useMemo, useRef, useState } from 'react'
import { calendarDates, calendarRange, groupCalendarTasks, pendingCount, type CalendarView } from './calendar'
import type { Database, Settings } from './database'
import { Icon } from './Icon'
import { addDays, displayedDue, localDate } from './task-date'
import { broadcastTaskChanges } from './task-alerts'
import { listTasks, reconcileTasks, updateTask } from './tasks'
import type { TaskWithSubtasks } from './task-types'

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

function fullDate(date: string): string {
  return Temporal.PlainDate.from(date).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

function loadLevel(count: number): number {
  return count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : 3
}

export function CalendarPage({ db, settings }: { db: Database; settings: Settings }) {
  const [selectedDate, setSelectedDate] = useState(() => localDate(settings.timezone))
  const [view, setView] = useState<CalendarView>('month')
  const [tasks, setTasks] = useState<TaskWithSubtasks[]>([])
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [now, setNow] = useState(() => new Date().toISOString())
  const weekScroll = useRef<HTMLDivElement>(null)
  const range = calendarRange(selectedDate, view, settings.weekStartsOn)
  const dates = useMemo(() => calendarDates(range.start, view === 'month' ? 42 : view === 'week' ? 7 : 1), [range.start, view])
  const grouped = useMemo(() => groupCalendarTasks(tasks, settings.timezone), [tasks, settings.timezone])
  const today = localDate(settings.timezone, now)

  useEffect(() => {
    let active = true
    let request = 0
    setLoading(true)
    setProgress(0)
    const reload = () => {
      const current = ++request
      const instant = new Date().toISOString()
      void (async () => {
        await reconcileTasks(db, instant, (count) => {
          if (active && current === request) setProgress(count)
        }, addDays(range.end, 2))
        const items = await listTasks(db)
        if (active && current === request) {
          setTasks(items)
          setNow(instant)
          setError('')
          setLoading(false)
        }
      })().catch((reason: unknown) => {
        if (active && current === request) {
          setLoading(false)
          setError(`Could not load calendar: ${message(reason)}`)
        }
      })
    }
    reload()
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('life-dashboard-tasks')
    channel?.addEventListener('message', reload)
    window.addEventListener('focus', reload)
    const timer = window.setInterval(reload, 60_000)
    return () => {
      active = false
      channel?.close()
      window.removeEventListener('focus', reload)
      window.clearInterval(timer)
    }
  }, [db, range.end, revision, settings.timezone])

  useEffect(() => {
    const container = weekScroll.current
    const selected = container?.querySelector<HTMLElement>('.calendar-week-column.selected')
    if (view === 'week' && container && selected) {
      const offset = selected.getBoundingClientRect().left - container.getBoundingClientRect().left
      container.scrollLeft += offset - (container.clientWidth - selected.clientWidth) / 2
    }
  }, [view, selectedDate, loading])

  async function toggleTask(task: TaskWithSubtasks) {
    setBusy(true)
    try {
      await updateTask(db, task.id, { ...task, status: task.status === 'completed' ? 'todo' : 'completed' })
      broadcastTaskChanges()
      setRevision((value) => value + 1)
    } catch (reason) {
      setError(`Could not update task: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  function move(direction: number) {
    const date = Temporal.PlainDate.from(selectedDate)
    setSelectedDate(view === 'month' ? date.add({ months: direction }).toString()
      : date.add({ days: direction * (view === 'week' ? 7 : 1) }).toString())
  }

  const title = view === 'month'
    ? Temporal.PlainDate.from(selectedDate).toLocaleString(undefined, { month: 'long', year: 'numeric' })
    : view === 'week'
      ? `${Temporal.PlainDate.from(range.start).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} – ${Temporal.PlainDate.from(range.end).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : fullDate(selectedDate)
  const selectedTasks = grouped.get(selectedDate) ?? []

  return <section className="calendar-page">
    <div className="calendar-heading">
      <div><div className="eyebrow">YOUR SCHEDULE</div><h1>Calendar</h1><p className="subtitle">See what is due and make room for what matters.</p></div>
      <a className="calendar-task-link" href="#tasks"><Icon name="tasks" /> Tasks</a>
    </div>
    <div className="calendar-toolbar">
      <div className="calendar-navigation">
        <button type="button" className="calendar-today" onClick={() => setSelectedDate(localDate(settings.timezone))}>Today</button>
        <button type="button" className="calendar-arrow previous" aria-label={`Previous ${view}`} onClick={() => move(-1)}><Icon name="chevron" /></button>
        <button type="button" className="calendar-arrow" aria-label={`Next ${view}`} onClick={() => move(1)}><Icon name="chevron" /></button>
        <h2>{title}</h2>
      </div>
      <div className="calendar-view-switch" aria-label="Calendar view">
        {(['month', 'week', 'day'] as const).map((value) => <button key={value} type="button" aria-pressed={view === value}
          className={view === value ? 'active' : ''} onClick={() => setView(value)}>{value}</button>)}
      </div>
    </div>
    <div className="calendar-legend"><span>Unfinished tasks</span><span className="legend-dot level-1" />1<span className="legend-dot level-2" />2–3<span className="legend-dot level-3" />4+</div>
    {error && <div role="alert" className="alert error">{error} <button type="button" onClick={() => setRevision((value) => value + 1)}>Retry</button></div>}
    {loading ? <p role="status" className="loading-tasks">Loading calendar{progress ? ` (${progress} occurrences checked)` : ''}…</p> : !error && <>
      {view === 'month' && <div className="calendar-month" aria-label={title}>
        <div className="calendar-weekdays">{dates.slice(0, 7).map((date) => <span key={date} title={Temporal.PlainDate.from(date).toLocaleString(undefined, { weekday: 'long' })}>{Temporal.PlainDate.from(date).toLocaleString(undefined, { weekday: 'short' })}</span>)}</div>
        <div className="calendar-month-grid">{dates.map((date) => {
          const dayTasks = grouped.get(date) ?? []
          const count = pendingCount(dayTasks)
          const day = Temporal.PlainDate.from(date)
          return <button type="button" key={date} aria-pressed={date === selectedDate}
            aria-label={`${fullDate(date)}, ${count} unfinished ${count === 1 ? 'task' : 'tasks'}`}
            onClick={() => setSelectedDate(date)}
            className={`calendar-cell level-${loadLevel(count)}${day.month !== Temporal.PlainDate.from(selectedDate).month ? ' outside' : ''}${date === today ? ' today' : ''}`}>
            <span className="calendar-cell-top"><span className="calendar-day-number">{day.day}</span>{count > 0 && <span className="calendar-count">{count}</span>}</span>
            <span className="calendar-previews">{dayTasks.slice(0, 2).map((task) => <span key={task.id} className={task.status === 'completed' ? 'calendar-preview done' : 'calendar-preview'}>{task.title}</span>)}
              {dayTasks.length > 2 && <span className="calendar-more">+{dayTasks.length - 2} more</span>}</span>
          </button>
        })}</div>
      </div>}
      {view === 'week' && <><p className="calendar-week-hint">Swipe sideways to see the full week.</p>
        <div ref={weekScroll} className="calendar-week-scroll"><div className="calendar-week" aria-label={title}>{dates.map((date) => {
        const dayTasks = grouped.get(date) ?? []
        const count = pendingCount(dayTasks)
        const day = Temporal.PlainDate.from(date)
        return <div key={date} className={`calendar-week-column level-${loadLevel(count)}${date === selectedDate ? ' selected' : ''}`}>
          <button type="button" className={date === today ? 'calendar-week-day today' : 'calendar-week-day'} aria-pressed={date === selectedDate}
            aria-label={`${fullDate(date)}, ${count} unfinished ${count === 1 ? 'task' : 'tasks'}`} onClick={() => setSelectedDate(date)}>
            <span>{day.toLocaleString(undefined, { weekday: 'short' })}</span><strong>{day.day}</strong><small>{count} to do</small>
          </button>
          <div className="calendar-week-tasks">{dayTasks.map((task) => <div key={task.id} className={task.status === 'completed' ? 'calendar-week-task done' : 'calendar-week-task'}>
            <span>{displayedDue(task, settings.timezone).time || 'No time'}</span>{task.title}
          </div>)}</div>
        </div>
      })}</div></div></>}
      <section className="calendar-agenda" aria-label={`Tasks for ${fullDate(selectedDate)}`}>
        <div className="calendar-agenda-heading"><div><div className="eyebrow">DAY AT A GLANCE</div><h2>{fullDate(selectedDate)}</h2></div>
          <span>{pendingCount(selectedTasks)} to do</span></div>
        {selectedTasks.length === 0 ? <p className="calendar-empty">No tasks scheduled for this day.</p>
          : <ul className="calendar-agenda-list">{selectedTasks.map((task) => {
            const due = displayedDue(task, settings.timezone)
            return <li key={task.id} className={task.status === 'completed' ? 'calendar-agenda-item done' : 'calendar-agenda-item'}>
              <span className="calendar-agenda-time">{due.time || 'No time'}</span>
              <button type="button" className="task-check" disabled={busy}
                aria-label={`${task.status === 'completed' ? 'Reopen' : 'Complete'} ${task.title}`}
                onClick={() => void toggleTask(task)}>{task.status === 'completed' && <Icon name="check" />}</button>
              <span className="calendar-agenda-title">{task.title}</span>
              {task.rootId && <Icon name="repeat" aria-label="Recurring task" />}
            </li>
          })}</ul>}
      </section>
    </>}
    <p className="task-hint">Counts show unfinished tasks due each day, not occupied hours. Times use {settings.timezone}.</p>
  </section>
}
