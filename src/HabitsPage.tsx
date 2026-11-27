import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { addHabitProgress, createHabit, deleteHabit, editHabit, listHabitViews, setHabitProgress, setHabitStatus } from './habits'
import type { HabitDay, HabitDraft, HabitView } from './habit-types'
import type { Database, Settings } from './database'
import { calendarDates, startOfWeek } from './calendar'
import { habitDayFraction } from './habit-calendar'
import { HabitCalendar, HabitProgressRing, HabitWeek } from './HabitCalendar'
import { Icon } from './Icon'
import { addDays, localDate } from './task-date'

const weekdayOptions = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' }, { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }, { value: 7, label: 'Sun' },
]

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

function emptyDraft(today: string): HabitDraft {
  return {
    name: '',
    description: '',
    startDate: today,
    durationDays: null,
    frequency: 'daily',
    weekdays: [],
    intervalDays: 2,
    weeklyTarget: 3,
    goalType: 'check',
    targetAmount: 1,
    unit: '',
  }
}

function scheduleLabel(habit: HabitDraft): string {
  if (habit.frequency === 'daily') return 'Every day'
  if (habit.frequency === 'weekdays') return habit.weekdays
    .map((value) => weekdayOptions.find((day) => day.value === value)?.label)
    .filter((label): label is string => Boolean(label))
    .join(', ')
  if (habit.frequency === 'weekly') return `${habit.weeklyTarget} successful ${habit.weeklyTarget === 1 ? 'day' : 'days'} per week`
  return `Every ${habit.intervalDays} days`
}

function formatDay(date: string): string {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(`${date}T12:00:00`))
}

function currentDraft(view: HabitView): HabitDraft {
  const { id: _id, status: _status, ...draft } = view.habit
  return { ...draft, weekdays: [...draft.weekdays] }
}

function progressText(day: HabitDay | null | undefined): string {
  if (!day) return 'No scheduled entry'
  if (day.frequency === 'weekly' && day.value === 0) return 'No activity yet'
  if (day.goalType === 'check') return day.complete ? 'Done' : 'Not done yet'
  return `${day.value} / ${day.targetAmount} ${day.unit}`.trim()
}

function heatLevel(day: HabitView['days'][number] | undefined): number {
  if (!day || day.value <= 0) return 0
  if (day.complete) return 3
  return day.value / day.targetAmount >= 0.5 ? 2 : 1
}

export function HabitsPage({ db, settings, startCreating = false, onCreateStarted }: { db: Database; settings: Settings; startCreating?: boolean; onCreateStarted?: () => void }) {
  const today = localDate(settings.timezone)
  const [habits, setHabits] = useState<HabitView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [filter, setFilter] = useState<'active' | 'paused' | 'archived'>('active')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState(today)
  const [calendarMode, setCalendarMode] = useState<'month' | 'week'>('month')
  const [busy, setBusy] = useState(false)
  const [editorOpen, setEditorOpen] = useState(startCreating)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<HabitDraft>(() => emptyDraft(today))
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({})
  const [historyCounts, setHistoryCounts] = useState<Record<string, number>>({})
  const [archivePrompt, setArchivePrompt] = useState<string | null>(null)
  const [recordValues, setRecordValues] = useState<Record<string, string>>({})
  const [, setClock] = useState(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const previousToday = useRef(today)
  useEffect(() => {
    if (startCreating) onCreateStarted?.()
  }, [startCreating, onCreateStarted])
  useEffect(() => {
    const dialog = dialogRef.current
    if (editorOpen && dialog && !dialog.open) dialog.showModal()
    if (!editorOpen && dialog?.open) dialog.close()
  }, [editorOpen])

  useEffect(() => {
    let active = true
    let request = 0
    const reload = () => {
      const current = ++request
      void listHabitViews(db, settings).then((views) => {
        if (active && current === request) {
          setHabits(views)
          setError('')
          setLoading(false)
        }
      }).catch((reason: unknown) => {
        if (active && current === request) {
          setError(`Could not load habits: ${message(reason)}`)
          setLoading(false)
        }
      })
    }
    reload()
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('life-dashboard-habits')
    channel?.addEventListener('message', reload)
    window.addEventListener('focus', reload)
    const timer = window.setInterval(() => {
      setClock((value) => value + 1)
      reload()
    }, 60_000)
    return () => {
      active = false
      channel?.close()
      window.removeEventListener('focus', reload)
      window.clearInterval(timer)
    }
  }, [db, revision, settings])

  const visibleHabits = useMemo(() => habits
    .filter((view) => view.habit.status === filter)
    .sort((a, b) => a.habit.name.localeCompare(b.habit.name)), [habits, filter])
  const selectedHabit = visibleHabits.find((view) => view.habit.id === selectedId)
  useEffect(() => {
    if (selectedHabit && window.matchMedia('(max-width: 760px)').matches) backRef.current?.focus()
  }, [selectedHabit?.habit.id])
  useEffect(() => {
    if (previousToday.current !== today) {
      if (selectedDate === previousToday.current) setSelectedDate(today)
      previousToday.current = today
    }
  }, [selectedDate, today])

  function chooseDate(date: string) {
    setSelectedDate(date)
    if (selectedId) setRecordValues((current) => ({ ...current, [selectedId]: '' }))
  }

  function openCreate() {
    setEditingId(null)
    setDraft(emptyDraft(localDate(settings.timezone)))
    setFormError('')
    setEditorOpen(true)
  }

  function openEdit(view: HabitView) {
    setEditingId(view.habit.id)
    setDraft(currentDraft(view))
    setFormError('')
    setEditorOpen(true)
  }

  function closeEditor() {
    setEditorOpen(false)
    setEditingId(null)
  }

  function closeDetails() {
    const previousId = selectedId
    setSelectedId(null)
    if (previousId) window.requestAnimationFrame(() => document.getElementById(`habit-row-${previousId}`)?.focus())
  }

  function announceChange() {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('life-dashboard-habits')
      channel.postMessage('changed')
      channel.close()
    }
    setRevision((value) => value + 1)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = draft.name.trim()
    if (!name) {
      setFormError('Give this habit a name.')
      return
    }
    if (draft.frequency === 'weekdays' && draft.weekdays.length === 0) {
      setFormError('Choose at least one weekday.')
      return
    }
    if (draft.frequency === 'interval' && (!Number.isInteger(draft.intervalDays) || draft.intervalDays < 1)) {
      setFormError('The interval must be at least one day.')
      return
    }
    if (draft.frequency === 'weekly' && (!Number.isInteger(draft.weeklyTarget) || draft.weeklyTarget < 1 || draft.weeklyTarget > 7)) {
      setFormError('Choose between one and seven successful days per week.')
      return
    }
    if (draft.durationDays !== null && (!Number.isInteger(draft.durationDays) || draft.durationDays < 1)) {
      setFormError('A custom duration must be at least one calendar day.')
      return
    }
    if (draft.goalType === 'amount' && (!Number.isFinite(draft.targetAmount) || draft.targetAmount <= 0 || !draft.unit.trim())) {
      setFormError('Enter a positive daily amount and its unit.')
      return
    }
    setSaving(true)
    setFormError('')
    const value: HabitDraft = {
      ...draft,
      name,
      description: draft.description.trim(),
      unit: draft.unit.trim(),
      targetAmount: draft.goalType === 'check' ? 1 : draft.targetAmount,
      weekdays: draft.frequency === 'weekdays' ? [...draft.weekdays].sort((a, b) => a - b) : [...draft.weekdays],
    }
    try {
      if (editingId) await editHabit(db, settings, editingId, value)
      else await createHabit(db, settings, value)
      setEditorOpen(false)
      setEditingId(null)
      announceChange()
    } catch (reason) {
      setFormError(`Could not save habit: ${message(reason)}`)
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(view: HabitView, status: 'active' | 'paused' | 'archived') {
    setBusy(true)
    setError('')
    try {
      await setHabitStatus(db, settings, view.habit.id, status)
      setArchivePrompt(null)
      setFilter(status)
      announceChange()
    } catch (reason) {
      setError(`Could not update habit status: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function removeHabit(view: HabitView) {
    if (!window.confirm(`Permanently delete "${view.habit.name}" and all of its history? This cannot be undone. Archive it instead to keep its history.`)) return
    setBusy(true)
    setError('')
    try {
      await deleteHabit(db, view.habit.id)
      setSelectedId(null)
      setArchivePrompt(null)
      announceChange()
    } catch (reason) {
      setError(`Could not delete habit: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function record(view: HabitView, date: string, value: number, mode: 'set' | 'add' = 'set', clearInput = false) {
    if (!date) {
      setError('Choose a scheduled date.')
      return
    }
    if (!Number.isFinite(value) || value < 0 || (mode === 'add' && value === 0)) {
      setError(mode === 'add' ? 'Enter a positive amount to add.' : 'Progress must be zero or a positive number.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (mode === 'add') await addHabitProgress(db, settings, view.habit.id, date, value)
      else await setHabitProgress(db, settings, view.habit.id, date, value)
      if (clearInput) setRecordValues((current) => ({ ...current, [view.habit.id]: '' }))
      announceChange()
    } catch (reason) {
      setError(`Could not record progress: ${message(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  return <section className="habits-page">
    {error && <div role="alert" className="alert error">{error}<button type="button" onClick={() => setRevision((value) => value + 1)}>Retry</button></div>}
    <div className={`habit-workspace${selectedHabit ? ' has-selection' : ''}`}>
      <div className="habit-list-pane">
        <div className="habits-heading">
          <div><h1>Habits</h1></div>
          <button className="button habits-add" type="button" onClick={openCreate}><Icon name="plus" /> New habit</button>
        </div>
        <div className="habits-toolbar">
          <div className="habit-tabs" role="tablist" aria-label="Habit status">
            {(['active', 'paused', 'archived'] as const).map((value) => <button key={value} type="button" role="tab"
              aria-selected={filter === value} className={filter === value ? 'selected' : ''} onClick={() => { setFilter(value); setSelectedId(null); setArchivePrompt(null) }}>
              {value === 'active' ? 'Active' : value === 'paused' ? 'Paused' : 'Archived'}
              <span>{habits.filter((view) => view.habit.status === value).length}</span>
            </button>)}
          </div>
        </div>
        <HabitWeek habits={habits} settings={settings} today={today} date={selectedDate} onDateChange={chooseDate} />
        <div className="habit-list-caption"><span>{selectedDate === today ? 'Today' : formatDay(selectedDate)}</span><span>WEEKLY ACTIVITY</span></div>
        {loading ? <p role="status" className="habits-loading">Loading your habits…</p> : visibleHabits.length === 0
          ? <div className="habits-empty">
              <span className="habit-empty-icon"><Icon name={filter === 'archived' ? 'checklist' : 'habits'} /></span>
              <h2>{filter === 'active' ? 'Start with one small habit' : filter === 'paused' ? 'Nothing on pause' : 'No archived habits'}</h2>
              <p>{filter === 'active' ? 'Create a habit and make space for what matters.' : filter === 'paused' ? 'Paused habits will appear here.' : 'Archived habits remain here with their history.'}</p>
            </div>
          : <div className="habit-list">{visibleHabits.map((view) => {
              const dayMap = new Map(view.days.map((day) => [day.date, day]))
              const quickDay = dayMap.get(selectedDate)
              const canRecord = view.habit.status === 'active' && Boolean(quickDay)
              const weekDates = calendarDates(startOfWeek(selectedDate, settings.weekStartsOn), 7)
              return <div className={`habit-list-row${selectedId === view.habit.id ? ' selected' : ''}`} key={view.habit.id}>
                <button type="button" id={`habit-row-${view.habit.id}`} className="habit-list-select" aria-pressed={selectedId === view.habit.id}
                  onClick={() => { setSelectedId(view.habit.id); setArchivePrompt(null) }}>
                  <span className={`habit-list-icon${quickDay?.complete ? ' complete' : ''}`}><Icon name="habits" /></span>
                  <span className="habit-list-name"><strong>{view.habit.name}</strong><small>{progressText(quickDay)}</small></span>
                  <span className="habit-list-days">{weekDates.map((date) =>
                    <HabitProgressRing key={date} small fraction={habitDayFraction(dayMap.get(date))} />)}</span>
                  <span className="sr-only">Week: {weekDates.map((date) => `${formatDay(date)}: ${date > today ? 'future day' : progressText(dayMap.get(date))}`).join('; ')}</span>
                </button>
                {canRecord && quickDay?.goalType === 'check' && <button type="button" className={`habit-list-check${quickDay.complete ? ' checked' : ''}`}
                  disabled={busy} aria-label={`${quickDay.complete ? 'Undo' : 'Mark'} ${view.habit.name} ${quickDay.complete ? 'for' : 'done for'} ${selectedDate === today ? 'today' : formatDay(selectedDate)}`}
                  aria-pressed={quickDay.complete} onClick={() => void record(view, selectedDate, quickDay.complete ? 0 : 1)}><Icon name="check" /></button>}
                {canRecord && quickDay?.goalType === 'amount' && <button type="button" className={`habit-list-check habit-list-increment${quickDay.complete ? ' checked' : ''}`}
                  disabled={busy || quickDay.complete} aria-label={quickDay.complete ? `${view.habit.name} complete for ${selectedDate === today ? 'today' : formatDay(selectedDate)}` : `Add 1 ${quickDay.unit} to ${view.habit.name} for ${selectedDate === today ? 'today' : formatDay(selectedDate)}`}
                  onClick={() => void record(view, selectedDate, 1, 'add')}><Icon name={quickDay.complete ? 'check' : 'plus'} /></button>}
              </div>
            })}</div>}
      </div>
      <div className="habit-detail-pane">
        {!selectedHabit ? <div className="habit-detail-empty">
          <span className="habit-empty-icon"><Icon name="habits" /></span>
          <h2>Select a habit</h2><p>Choose a habit to see its progress and history.</p>
        </div> : [selectedHabit].map((view) => {
          const habit = view.habit
          const selectedDay = view.days.find((day) => day.date === selectedDate)
          const recordGoal = selectedDay?.goalType ?? habit.goalType
          const inputValue = recordValues[habit.id] ?? ''
          const dayMap = new Map(view.days.map((day) => [day.date, day]))
          const days = Array.from({ length: 84 }, (_, index) => addDays(today, index - 83))
          const isArchived = habit.status === 'archived'
          const finiteEnd = habit.durationDays === null ? null : addDays(habit.startDate, habit.durationDays - 1)
          const ended = finiteEnd !== null && finiteEnd < today
          return <article className={`habit-card ${habit.status}`} key={habit.id}>
            <div className="habit-card-main">
              <button ref={backRef} type="button" className="habit-back" onClick={closeDetails}>← All habits</button>
              <div className="habit-card-top">
                <div className="habit-title-group">
                  <span className={`habit-status-mark ${view.today?.complete ? 'complete' : ''}`} aria-hidden="true">{view.today?.complete ? <Icon name="check" /> : <Icon name="habits" />}</span>
                  <div className="habit-title-copy"><div className="habit-title-line"><h2>{habit.name}</h2><span className={`habit-status-pill ${habit.status}`}>{habit.status === 'active' && ended ? 'ended' : habit.status}</span></div>
                    <p>{habit.description || scheduleLabel(habit)}</p></div>
                </div>
                <div className="habit-card-actions">
                  {!isArchived && <button type="button" className="habit-action" disabled={busy} onClick={() => openEdit(view)}>Edit</button>}
                  {habit.status === 'active' && <button type="button" className="habit-action" disabled={busy} onClick={() => void changeStatus(view, 'paused')}>Pause</button>}
                  {habit.status === 'paused' && <button type="button" className="habit-action" disabled={busy} onClick={() => void changeStatus(view, 'active')}>Resume</button>}
                  {isArchived && <button type="button" className="habit-action" disabled={busy} onClick={() => void changeStatus(view, 'active')}>Restore</button>}
                  {!isArchived && archivePrompt !== habit.id && <button type="button" className="habit-action danger" disabled={busy} onClick={() => setArchivePrompt(habit.id)}>Archive</button>}
                  <button type="button" className="habit-action danger" disabled={busy} onClick={() => void removeHabit(view)}>Delete</button>
                </div>
              </div>
              {archivePrompt === habit.id && <div className="habit-archive-confirm" role="group" aria-label={`Confirm archiving ${habit.name}`}>
                <span>Archive this habit? Its history will remain available.</span>
                <button type="button" className="habit-action danger" disabled={busy} onClick={() => void changeStatus(view, 'archived')}>Yes, archive</button>
                <button type="button" className="habit-action" onClick={() => setArchivePrompt(null)}>Cancel</button>
              </div>}
              <div className="habit-meta">
                <span><Icon name="repeat" />{scheduleLabel(habit)}</span>
                <span><Icon name="flag" />{habit.goalType === 'check' ? 'Daily check-off' : `${habit.targetAmount} ${habit.unit} per day`}</span>
                <span><Icon name="calendar" />{habit.durationDays === null ? 'Forever' : `${habit.durationDays} days · ends ${formatDay(finiteEnd!)}`}</span>
              </div>
              <div className="habit-progress-row">
                <div className="habit-today-progress"><span className="eyebrow">{selectedDate === today ? 'TODAY' : formatDay(selectedDate)}</span><strong>{ended && selectedDate === today ? 'Goal duration ended' : progressText(selectedDay)}</strong></div>
                {habit.status === 'active' && <div className="habit-record-controls">
                  <label className="habit-record-date">Record for
                    <input type="date" autoComplete="off" aria-label={`Record ${habit.name} for date`} value={selectedDate} max={today}
                      onChange={(event) => {
                        const date = event.target.value
                        if (date && date <= today) chooseDate(date)
                      }} />
                  </label>
                  {recordGoal === 'check'
                    ? <button type="button" className={`habit-check-button${selectedDay?.complete || (selectedDate === today && view.today?.complete) ? ' checked' : ''}`}
                        disabled={busy || !selectedDay} aria-pressed={Boolean(selectedDay?.complete || (selectedDate === today && view.today?.complete))}
                        onClick={() => void record(view, selectedDate, selectedDay?.complete || (selectedDate === today && view.today?.complete) ? 0 : 1)}>
                        <Icon name="check" />{selectedDay?.complete || (selectedDate === today && view.today?.complete) ? 'Done' : 'Mark done'}
                      </button>
                    : <div className="habit-amount-entry">
                        <label className="sr-only" htmlFor={`progress-${habit.id}`}>Amount for {habit.name}</label>
                        <input id={`progress-${habit.id}`} type="number" autoComplete="off" min="0" step="any" value={inputValue} placeholder="Amount"
                          onChange={(event) => setRecordValues((current) => ({ ...current, [habit.id]: event.target.value }))} />
                        <span>{selectedDay?.unit ?? habit.unit}</span>
                        <button type="button" className="habit-check-button" disabled={busy || !selectedDay || selectedDay.complete || inputValue === '' || !Number.isFinite(Number(inputValue)) || Number(inputValue) <= 0}
                          onClick={() => void record(view, selectedDate, Number(inputValue), 'add', true)}>Add</button>
                        <button type="button" className="habit-check-button" disabled={busy || !selectedDay || inputValue === '' || !Number.isFinite(Number(inputValue)) || Number(inputValue) < 0}
                          onClick={() => void record(view, selectedDate, Number(inputValue), 'set', true)}>Set total</button>
                      </div>}
                </div>}
              </div>
              {habit.status === 'paused' && <p className="habit-status-note">Paused now. Already-scheduled today remains part of your history{finiteEnd ? `, and the end date stays ${formatDay(finiteEnd)}` : ''}.</p>}
              <div className="habit-stats">
                <div><strong>{view.currentStreak}</strong><span>current streak</span></div>
                <div><strong>{view.longestStreak}</strong><span>best streak</span></div>
                <div><strong>{view.weeklyPercent === null ? '—' : `${Math.round(view.weeklyPercent)}%`}</strong><span>weekly consistency</span></div>
                <div><strong>{view.monthlyPercent === null ? '—' : `${Math.round(view.monthlyPercent)}%`}</strong><span>monthly consistency</span></div>
              </div>
              <HabitCalendar view={view} settings={settings} today={today} date={selectedDate} mode={calendarMode}
                onModeChange={setCalendarMode} onDateChange={chooseDate} />
              <button type="button" className="habit-history-toggle" aria-expanded={Boolean(historyOpen[habit.id])}
                onClick={() => setHistoryOpen((current) => ({ ...current, [habit.id]: !current[habit.id] }))}>
                <span><Icon name="calendar" /> History &amp; streaks</span><Icon name="chevron" className={historyOpen[habit.id] ? 'rotated' : ''} />
              </button>
              {historyOpen[habit.id] && <div className="habit-history">
                <div className="habit-heatmap" role="group" aria-label={`${habit.name}, last 12 weeks`}>
                  <div className="habit-heatmap-months"><span>12 weeks ago</span><span>Today</span></div>
                  <div className="habit-heatmap-grid">{days.map((date) => {
                    const day = dayMap.get(date)
                    return <span key={date} className={`habit-heat-cell level-${heatLevel(day)}${date === today ? ' today' : ''}`}
                      title={`${formatDay(date)}: ${day ? day.goalType === 'amount' ? `${day.value} / ${day.targetAmount} ${day.unit}` : day.complete ? 'Done' : 'Not done' : 'No scheduled entry'}`}
                      aria-label={`${formatDay(date)}: ${day ? day.complete ? 'complete' : day.value > 0 ? 'in progress' : 'not complete' : 'no scheduled entry'}`} />
                  })}</div>
                  <div className="habit-heat-legend"><span>Less</span>{[0, 1, 2, 3].map((level) => <span key={level} className={`habit-heat-cell level-${level}`} aria-hidden="true" />)}<span>More</span></div>
                </div>
                <div className="habit-period-history"><h3>Recent periods</h3>
                  {view.periods.length === 0 ? <p>No period history yet.</p> : <ul>{[...view.periods].reverse().slice(0, 6).map((period) =>
                    <li key={`${period.startDate}-${period.endDate}`}><span>{formatDay(period.startDate)} – {formatDay(period.endDate)}</span>
                      <strong>{period.completed} / {period.target} days</strong><span className={period.complete ? 'period-done' : ''}>{period.complete ? 'Complete' : period.eligible ? 'Missed' : 'In progress'}</span>
                    </li>)}</ul>}
                </div>
                <div className="habit-period-history"><h3>Daily history</h3>
                  {view.days.length === 0 ? <p>No daily history yet.</p> : <>
                    <ul>{[...view.days].reverse().slice(0, historyCounts[habit.id] ?? 7).map((day) =>
                      <li key={day.date}><span>{formatDay(day.date)}</span>
                        <strong>{day.goalType === 'amount' ? `${day.value} / ${day.targetAmount} ${day.unit}` : day.complete ? 'Done' : 'Not done'}</strong>
                        <span className={day.complete ? 'period-done' : ''}>{day.complete ? 'Complete' : day.value > 0 ? 'In progress' : 'Not completed'}</span>
                      </li>)}</ul>
                    {(historyCounts[habit.id] ?? 7) < view.days.length && <button type="button" className="habit-action"
                      onClick={() => setHistoryCounts((current) => ({ ...current, [habit.id]: (current[habit.id] ?? 7) + 14 }))}>Show earlier days</button>}
                    {(historyCounts[habit.id] ?? 7) > 7 && <button type="button" className="habit-action"
                      onClick={() => setHistoryCounts((current) => ({ ...current, [habit.id]: 7 }))}>Show fewer</button>}
                  </>}
                </div>
              </div>}
            </div>
          </article>
        })}
      </div>
    </div>

    <dialog ref={dialogRef} className="habit-dialog" aria-labelledby="habit-editor-title" onClose={() => {
      if (editorOpen) {
        setEditorOpen(false)
        setEditingId(null)
      }
    }} onCancel={() => {
      setEditorOpen(false)
      setEditingId(null)
    }}>
      <form className="habit-editor" autoComplete="off" onSubmit={(event) => void submit(event)}>
        <div className="habit-editor-heading"><div><div className="eyebrow">{editingId ? 'UPDATE YOUR RHYTHM' : 'START SMALL'}</div>
          <h2 id="habit-editor-title">{editingId ? 'Edit habit' : 'Create a habit'}</h2></div>
          <button type="button" className="quick-close" onClick={closeEditor} aria-label="Close habit editor"><Icon name="close" /></button>
        </div>
        <p className="habit-editor-note">If today is already scheduled, schedule and goal edits preserve it and take effect tomorrow. Otherwise, a new schedule can start today. Status changes take effect immediately; any habit already scheduled today stays in history. Paused calendar days still count toward a fixed finite end date.</p>
        {formError && <p role="alert" className="validation">{formError}</p>}
        <label className="habit-form-label" htmlFor="habit-name">Habit name
          <input id="habit-name" autoFocus autoComplete="off" autoCorrect="off" spellCheck={false} required maxLength={100} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="e.g. Read a few pages" />
        </label>
        <label className="habit-form-label" htmlFor="habit-description">A little context <span>optional</span>
          <textarea id="habit-description" autoComplete="off" autoCorrect="off" spellCheck={false} rows={2} maxLength={300} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="Why does this matter to you?" />
        </label>
        <div className="habit-form-pair">
          <label className="habit-form-label" htmlFor="habit-start">Start date
            <input id="habit-start" type="date" required value={draft.startDate} onChange={(event) => setDraft({ ...draft, startDate: event.target.value })} />
          </label>
          <label className="habit-form-label" htmlFor="habit-duration">Duration
            <select id="habit-duration" value={draft.durationDays === null ? 'forever' : 'custom'}
              onChange={(event) => setDraft({ ...draft, durationDays: event.target.value === 'forever' ? null : Math.max(1, draft.durationDays ?? 21) })}>
              <option value="forever">Forever</option><option value="custom">Custom</option>
            </select>
          </label>
        </div>
        {draft.durationDays !== null && <label className="habit-form-label" htmlFor="habit-days">Custom duration <span>inclusive calendar days from the start date</span>
          <div className="habit-inline-input"><input id="habit-days" type="number" min="1" step="1" required value={draft.durationDays}
            onChange={(event) => setDraft({ ...draft, durationDays: Number(event.target.value) })} /><span>days</span></div>
        </label>}
        <fieldset className="habit-form-fieldset"><legend>Schedule</legend>
          <div className="habit-frequency-choices">
            {([
              ['daily', 'Every day'],
              ['weekdays', 'Selected weekdays'],
              ['weekly', 'Weekly goal'],
              ['interval', 'Every N days'],
            ] as const).map(([frequency, label]) => <label key={frequency} className={draft.frequency === frequency ? 'chosen' : ''}>
              <input type="radio" name="habit-frequency" value={frequency} checked={draft.frequency === frequency}
                onChange={() => setDraft({ ...draft, frequency })} />{label}
            </label>)}
          </div>
          {draft.frequency === 'weekdays' && <div className="habit-weekday-picker" aria-label="Choose weekdays">
            {weekdayOptions.map((day) => <label key={day.value} className={draft.weekdays.includes(day.value) ? 'chosen' : ''}>
              <input type="checkbox" checked={draft.weekdays.includes(day.value)} onChange={(event) => setDraft({
                ...draft, weekdays: event.target.checked ? [...draft.weekdays, day.value] : draft.weekdays.filter((value) => value !== day.value),
              })} />{day.label}
            </label>)}
          </div>}
          {draft.frequency === 'weekly' && <label className="habit-form-label" htmlFor="habit-weekly-target">Successful days per week
            <input id="habit-weekly-target" type="number" min="1" max="7" step="1" value={draft.weeklyTarget}
              onChange={(event) => setDraft({ ...draft, weeklyTarget: Number(event.target.value) })} />
            <small>Each distinct day counts once when it reaches the daily goal, no matter how many times you record it.</small>
            <small>For partial weeks at the start, end, pause, or schedule edit, the target is capped by the number of available calendar days.</small>
          </label>}
          {draft.frequency === 'interval' && <label className="habit-form-label" htmlFor="habit-interval">Repeat every
            <div className="habit-inline-input"><input id="habit-interval" type="number" min="1" step="1" value={draft.intervalDays}
              onChange={(event) => setDraft({ ...draft, intervalDays: Number(event.target.value) })} /><span>days</span></div>
          </label>}
        </fieldset>
        <fieldset className="habit-form-fieldset"><legend>Daily goal</legend>
          <div className="habit-goal-choices">
            <label className={draft.goalType === 'check' ? 'chosen' : ''}><input type="radio" name="habit-goal" checked={draft.goalType === 'check'}
              onChange={() => setDraft({ ...draft, goalType: 'check', targetAmount: 1 })} /><span><strong>Check it off</strong><small>One completion per day</small></span></label>
            <label className={draft.goalType === 'amount' ? 'chosen' : ''}><input type="radio" name="habit-goal" checked={draft.goalType === 'amount'}
              onChange={() => setDraft({ ...draft, goalType: 'amount' })} /><span><strong>Reach an amount</strong><small>Track a daily quantity</small></span></label>
          </div>
          {draft.goalType === 'amount' && <div className="habit-form-pair amount-pair">
            <label className="habit-form-label" htmlFor="habit-target-amount">Target per day
              <input id="habit-target-amount" type="number" min="0.01" step="any" required value={draft.targetAmount}
                onChange={(event) => setDraft({ ...draft, targetAmount: Number(event.target.value) })} />
            </label>
            <label className="habit-form-label" htmlFor="habit-unit">Unit
              <input id="habit-unit" autoComplete="off" autoCorrect="off" spellCheck={false} required maxLength={30} value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} placeholder="glasses, pages…" />
            </label>
          </div>}
        </fieldset>
        <div className="habit-editor-footer">
          <button type="button" className="button secondary" onClick={closeEditor}>Cancel</button>
          <button type="submit" className="button" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create habit'}</button>
        </div>
      </form>
    </dialog>
  </section>
}
