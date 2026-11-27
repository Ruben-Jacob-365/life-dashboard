import { useState } from 'react'
import type { Database, Settings } from './database'
import { Icon } from './Icon'
import { addHabitProgress, setHabitProgress } from './habits'
import type { HabitView } from './habit-types'
import { activityBuckets, dashboardData, overdueAging, weeklyTaskInsights, type ActivityBucket } from './insights'
import { TaskEditor } from './TaskEditor'
import { broadcastTaskChanges, isReminderDue } from './task-alerts'
import { displayedDue, formatDueDate } from './task-date'
import { createTask, taskSuggestions, updateTask } from './tasks'
import type { NamedValue, TaskWithSubtasks } from './task-types'
import { useInsights } from './useInsights'

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

function dayLabel(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
}

function timeLabel(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(new Date(instant))
}

function dateTimeLabel(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(new Date(instant))
}

export function DashboardPage({ db, settings, onNewHabit }: { db: Database; settings: Settings; onNewHabit: () => void }) {
  const { tasks, habits, now, loading, ready, error, refresh } = useInsights(db, settings)
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editor, setEditor] = useState(false)
  const [suggestions, setSuggestions] = useState<{ categories: NamedValue[]; tags: NamedValue[] }>({ categories: [], tags: [] })
  const data = dashboardData(tasks, habits, settings, now)
  const activity = activityBuckets(tasks, habits, settings, now)
  const week = activity.weeks[activity.weeks.length - 1]!

  async function perform(action: () => Promise<void>, channel: 'tasks' | 'habits') {
    setBusy(true)
    setActionError('')
    try {
      await action()
      if (channel === 'tasks') broadcastTaskChanges()
      else if (typeof BroadcastChannel !== 'undefined') {
        const notify = new BroadcastChannel('life-dashboard-habits')
        notify.postMessage('changed')
        notify.close()
      }
      await refresh()
      return true
    } catch (reason) {
      setActionError(`Could not update ${channel}: ${message(reason)}`)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function openTaskEditor() {
    setBusy(true)
    setActionError('')
    try {
      setSuggestions(await taskSuggestions(db))
      setEditor(true)
    } catch (reason) {
      setActionError(`Could not open task editor: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function completeTask(task: TaskWithSubtasks) {
    await perform(() => updateTask(db, task.id, { ...task, status: 'completed' }), 'tasks')
  }

  async function recordHabit(view: HabitView) {
    const day = view.today
    if (!day) return
    await perform(() => day.goalType === 'check'
      ? setHabitProgress(db, settings, view.habit.id, data.today, day.complete ? 0 : 1)
      : addHabitProgress(db, settings, view.habit.id, data.today, 1), 'habits')
  }

  const completedHabits = data.todayHabits.filter((view) => view.today?.complete).length
  const todayDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: settings.timezone }).format(new Date(now))
  return <section className="insights-page">
    <div className="insights-heading"><div><div className="eyebrow">{todayDate}</div><h1>Welcome back</h1></div>
      <div className="insights-actions"><button type="button" className="button secondary" onClick={onNewHabit} disabled={busy}>New habit</button>
        <button type="button" className="primary-add" onClick={() => void openTaskEditor()} disabled={busy}><Icon name="plus" /> New task</button></div>
    </div>
    {(error || (actionError && !editor)) && <p role="alert" className="alert error">{error || actionError}</p>}
    {editor && <TaskEditor editor={{ kind: 'new' }} timezone={settings.timezone} suggestions={suggestions} busy={busy} error={actionError}
      onClearError={() => setActionError('')} onCancel={() => { setEditor(false); setActionError('') }}
      onSubmit={async (draft, frequency, reminder) => {
        if (await perform(() => createTask(db, draft, frequency, new Date().toISOString(), reminder), 'tasks')) setEditor(false)
      }} />}
    {loading ? <p role="status">Loading your dashboard…</p> : ready && <>
      <div className="insights-metrics">
        <a href="#tasks" className="insight-metric"><span>Pending tasks</span><strong>{data.actionable.length}</strong><small>Overdue, undated or due within 7 days</small></a>
        <a href="#tasks" className="insight-metric"><span>Overdue</span><strong>{data.overdue.length}</strong><small>Unfinished tasks past their due time</small></a>
        <a href="#tasks" className="insight-metric"><span>Reminders</span><strong>{data.reminders.length}</strong><small>Missed or within the next 7 days</small></a>
        <a href="#habits" className="insight-metric"><span>Today's habits</span><strong>{completedHabits} / {data.todayHabits.length}</strong><small>Active habits available today</small></a>
      </div>
      <div className="insights-grid">
        <section className="insight-card"><div className="insight-card-heading"><h2>Today's schedule</h2><a href="#events">Calendar</a></div>
          {data.schedule.length === 0 ? <p className="insight-empty">No timed tasks or reminders today.</p> : <ul className="insight-list">
            {data.schedule.map((item) => <li key={`${item.kind}-${item.id}`}><time>{timeLabel(item.instant, settings.timezone)}</time>
              <span>{item.title}<small>{item.kind === 'task' ? 'Task due' : 'Reminder'}</small></span></li>)}
          </ul>}
          {data.todayTasks.some((task) => !task.dueTime) && <p className="insight-note">Date-only tasks appear in Today's tasks.</p>}
        </section>
        <section className="insight-card"><div className="insight-card-heading"><h2>Today's tasks</h2><a href="#tasks">All tasks</a></div>
          {data.todayTasks.length === 0 ? <p className="insight-empty">No unfinished tasks due today.</p> : <ul className="insight-list">
            {data.todayTasks.map((task) => <li key={task.id}>
              <button type="button" className="task-check" disabled={busy} aria-label={`Complete ${task.title}`} onClick={() => void completeTask(task)} />
              <span>{task.title}</span><small>{displayedDue(task, settings.timezone).time || 'All day'}</small>
            </li>)}
          </ul>}
        </section>
        <section className="insight-card"><div className="insight-card-heading"><h2>Today's habits</h2><a href="#habits">All habits</a></div>
          {data.todayHabits.length === 0 ? <p className="insight-empty">No active habits available today.</p> : <ul className="insight-list">
            {data.todayHabits.map((view) => {
              const day = view.today!
              return <li key={view.habit.id}><span>{view.habit.name}<small>{day.goalType === 'amount' ? `${day.value} / ${day.targetAmount} ${day.unit}` : day.complete ? 'Done' : 'Not done'}</small></span>
                <button type="button" className={`habit-list-check habit-list-increment${day.complete ? ' checked' : ''}`}
                  aria-label={day.goalType === 'check' ? `${day.complete ? 'Undo' : 'Complete'} ${view.habit.name}` : day.complete ? `${view.habit.name} complete` : `Add one to ${view.habit.name}`}
                  disabled={busy || (day.goalType === 'amount' && day.complete)} onClick={() => void recordHabit(view)}><Icon name={day.complete || day.goalType === 'check' ? 'check' : 'plus'} /></button>
              </li>
            })}
          </ul>}
          {data.todayHabits.some((view) => view.today?.frequency === 'weekly') && <p className="insight-note">Weekly goals are optional on any individual day.</p>}
        </section>
        <section className="insight-card"><div className="insight-card-heading"><h2>Reminders</h2><a href="#tasks">Tasks</a></div>
          {data.reminders.length === 0 ? <p className="insight-empty">No missed reminders or reminders in the next 7 days.</p> : <ul className="insight-list">
            {data.reminders.map((task) => <li key={task.id}><span>{task.title}<small>{dateTimeLabel(task.reminder!.scheduledAt, settings.timezone)}</small></span>
              {isReminderDue(task, now) && <small className="insight-overdue">Due</small>}</li>)}
          </ul>}
        </section>
        <section className="insight-card"><div className="insight-card-heading"><h2>Coming up</h2><a href="#events">Calendar</a></div>
          {data.actionable.filter((task) => displayedDue(task, settings.timezone).date > data.today).length === 0
            ? <p className="insight-empty">No tasks due in the next 6 days.</p>
            : <ul className="insight-list">{data.actionable.filter((task) => displayedDue(task, settings.timezone).date > data.today)
              .sort((a, b) => {
                const first = displayedDue(a, settings.timezone)
                const second = displayedDue(b, settings.timezone)
                return first.date.localeCompare(second.date) || (first.time || '99:99').localeCompare(second.time || '99:99')
              }).map((task) => <li key={task.id}><span>{task.title}</span><small>{formatDueDate(displayedDue(task, settings.timezone).date, settings.timezone, now)}</small></li>)}</ul>}
        </section>
        <section className="insight-card insight-wide"><div className="insight-card-heading"><h2>This week</h2><a href="#analytics">Analytics</a></div>
          <div className="insight-week"><div><strong>{week.tasks}</strong><span>tasks completed</span></div><div><strong>{week.habits}</strong><span>habit days completed</span></div></div>
          <p className="insight-note">{dayLabel(week.start, { month: 'short', day: 'numeric' })} – {dayLabel(week.end, { month: 'short', day: 'numeric' })}. Task completions reflect currently completed tasks.</p>
        </section>
      </div>
    </>}
  </section>
}

function ActivityChart({ title, buckets, unit, showHabits = false }: { title: string; buckets: ActivityBucket[]; unit: 'day' | 'week' | 'month'; showHabits?: boolean }) {
  const max = Math.max(1, ...buckets.flatMap((bucket) => showHabits ? [bucket.tasks, bucket.habits] : [bucket.tasks]))
  const label = (bucket: ActivityBucket) => unit === 'month'
    ? dayLabel(bucket.start, { month: 'short', year: 'numeric' })
    : dayLabel(bucket.start, { month: 'short', day: 'numeric' })
  return <section className="insight-card chart-card"><h2>{title}</h2>
    {buckets.every((bucket) => bucket.tasks === 0 && (!showHabits || bucket.habits === 0))
      ? <p className="insight-empty">No completed activity in this period.</p>
      : <><div className="chart-legend"><span>Tasks</span>{showHabits && <span>Habit days</span>}</div>
    <div className="chart-bars" role="list" aria-label={title}>
      {buckets.map((bucket) => <div className="chart-column" role="listitem" key={bucket.start}
        aria-label={`${label(bucket)}: ${bucket.tasks} tasks${showHabits ? `, ${bucket.habits} habit days` : ''}`}>
        <div className="chart-bar-area"><div className="chart-bar task-bar" style={{ height: `${bucket.tasks / max * 100}%` }} title={`${bucket.tasks} tasks`} />
          {showHabits && <div className="chart-bar habit-bar" style={{ height: `${bucket.habits / max * 100}%` }} title={`${bucket.habits} habit days`} />}</div>
        <span>{label(bucket)}</span>
        <small>{bucket.tasks}{showHabits ? ` / ${bucket.habits}` : ''}</small>
      </div>)}
    </div></>}
  </section>
}

export function AnalyticsPage({ db, settings }: { db: Database; settings: Settings }) {
  const { tasks, habits, now, loading, ready, error } = useInsights(db, settings)
  const data = dashboardData(tasks, habits, settings, now)
  const activity = activityBuckets(tasks, habits, settings, now)
  const weekly = weeklyTaskInsights(tasks, settings, now)
  const aging = overdueAging(tasks, settings, now)
  const maxAging = Math.max(1, ...aging.map((item) => item.count))
  const maxTag = Math.max(1, weekly.untagged, ...weekly.tagCounts.map((item) => item.count))
  return <section className="insights-page">
    <h1>Analytics</h1>
    {error && <p role="alert" className="alert error">{error}</p>}
    {loading ? <p role="status">Loading analytics…</p> : ready && <>
      <div className="insights-metrics analytics-metrics">
        <div className="insight-metric"><span>Completed this week</span><strong>{weekly.completed.length}</strong><small>{dayLabel(activity.weeks.at(-1)!.start, { month: 'short', day: 'numeric' })} – {dayLabel(data.today, { month: 'short', day: 'numeric' })}</small></div>
        <div className="insight-metric"><span>Pending tasks</span><strong>{data.actionable.length}</strong><small>Overdue, undated or due within 7 days</small></div>
      </div>
      <div className="insights-grid">
        <section className="insight-card"><h2>Overdue · by calendar days</h2>
          {data.overdue.length === 0 ? <p className="insight-empty">No overdue tasks.</p> : <ul className="insight-breakdown">
            {aging.map((item) => <li key={item.label}><span>{item.label}</span>
              <span className="insight-bar-track" aria-hidden="true"><span style={{ width: `${item.count / maxAging * 100}%` }} /></span>
              <strong>{item.count}</strong></li>)}
          </ul>}
        </section>
        <section className="insight-card"><h2>Completed by tag · this week</h2>
          {weekly.completed.length === 0 ? <p className="insight-empty">No tasks completed this week.</p> : <>
            <ul className="insight-breakdown">
              {weekly.tagCounts.map((item) => <li key={item.id}><span>#{item.name}</span>
                <span className="insight-bar-track" aria-hidden="true"><span style={{ width: `${item.count / maxTag * 100}%` }} /></span>
                <strong>{item.count}</strong></li>)}
              {weekly.untagged > 0 && <li><span>No tags</span>
                <span className="insight-bar-track" aria-hidden="true"><span style={{ width: `${weekly.untagged / maxTag * 100}%` }} /></span>
                <strong>{weekly.untagged}</strong></li>}
            </ul>
            {weekly.tagCounts.length > 0 && <p className="insight-note">Tasks can appear under multiple tags.</p>}
          </>}
        </section>
        <ActivityChart title="Daily activity · last 7 days" buckets={activity.days} unit="day" showHabits />
        <ActivityChart title="Task completions · last 8 weeks" buckets={activity.weeks} unit="week" />
        <ActivityChart title="Task completions · last 6 months" buckets={activity.months} unit="month" />
        <section className="insight-card"><h2>Habit consistency</h2>
          {habits.length === 0 ? <p className="insight-empty">Create a habit to see consistency and streaks.</p> : <ul className="insight-list">
            {habits.map((view) => <li key={view.habit.id}><span>{view.habit.name}<small>{view.habit.status} · {view.currentStreak} current / {view.longestStreak} best streak</small></span>
              <small>{view.weeklyPercent === null ? '—' : `${view.weeklyPercent}%`} week<br />{view.monthlyPercent === null ? '—' : `${view.monthlyPercent}%`} month</small></li>)}
          </ul>}
        </section>
      </div>
    </>}
  </section>
}
