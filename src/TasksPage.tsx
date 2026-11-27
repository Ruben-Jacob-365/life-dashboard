import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Database, Settings } from './database'
import { Icon } from './Icon'
import { addDays, displayedDue, dueInstant, formatDueDate, isOverdue, localDate } from './task-date'
import { TaskEditor, type TaskEditorTarget } from './TaskEditor'
import { createTask, deleteTask, editFutureSeries, listTasks, normalizeName, reconcileTasks, taskSuggestions, updateTask } from './tasks'
import type { NamedValue, TaskPriority, TaskStatus, TaskWithSubtasks } from './task-types'

type Filter = 'all' | 'today' | 'upcoming' | 'overdue'
type Sort = 'due' | 'priority' | 'created'

const priorityWeight: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 }
const statusNames: Record<TaskStatus, string> = { todo: 'To Do', 'in-progress': 'In Progress', completed: 'Completed' }

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

export function sortAndFilter(tasks: TaskWithSubtasks[], filter: Filter, sort: Sort, timezone: string, now: string, tagId = ''): TaskWithSubtasks[] {
  const today = localDate(timezone, now)
  return tasks.filter((task) => {
    if (tagId && !task.tagIds.includes(tagId)) return false
    const date = displayedDue(task, timezone).date
    if (filter === 'today') return date === today
    if (filter === 'upcoming') return task.status !== 'completed' && date >= today && !isOverdue(task, timezone, now)
    if (filter === 'overdue') return isOverdue(task, timezone, now)
    return true
  }).sort((a, b) => {
    const aDue = displayedDue(a, timezone)
    const bDue = displayedDue(b, timezone)
    const dateOrder = (aDue.date || '9999-99-99').localeCompare(bDue.date || '9999-99-99')
    const due = dateOrder || (a.dueTime && b.dueTime
      ? dueInstant(a).epochMilliseconds - dueInstant(b).epochMilliseconds
      : (aDue.time || '99:99').localeCompare(bDue.time || '99:99'))
    if (sort === 'priority') return priorityWeight[a.priority] - priorityWeight[b.priority] || due
    if (sort === 'created') return b.createdAt.localeCompare(a.createdAt) || due
    return due || a.createdAt.localeCompare(b.createdAt)
  })
}

export function TasksPage({ db, settings }: { db: Database; settings: Settings }) {
  const pageRef = useRef<HTMLElement>(null)
  const [tasks, setTasks] = useState<TaskWithSubtasks[]>([])
  const [suggestions, setSuggestions] = useState<{ categories: NamedValue[]; tags: NamedValue[] }>({ categories: [], tags: [] })
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedTag, setSelectedTag] = useState<NamedValue | null>(null)
  const [sort, setSort] = useState<Sort>('due')
  const [editor, setEditor] = useState<TaskEditorTarget>()
  const [busy, setBusy] = useState(false)
  const [visible, setVisible] = useState(25)
  const [completedVisible, setCompletedVisible] = useState(25)
  const [completedExpanded, setCompletedExpanded] = useState(false)
  const [now, setNow] = useState(() => new Date().toISOString())

  useEffect(() => {
    function closeOutsideMenus(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      pageRef.current?.querySelectorAll<HTMLDetailsElement>('details.task-actions[open]').forEach((menu) => {
        if (!menu.contains(target)) menu.open = false
      })
    }
    document.addEventListener('pointerdown', closeOutsideMenus, true)
    return () => document.removeEventListener('pointerdown', closeOutsideMenus, true)
  }, [])

  const refresh = useCallback(async () => {
    await reconcileTasks(db, new Date().toISOString(), setProgress)
    const [items, values] = await Promise.all([listTasks(db), taskSuggestions(db)])
    setTasks(items)
    setSuggestions(values)
    setNow(new Date().toISOString())
  }, [db])

  useEffect(() => {
    let active = true
    const reload = () => {
      refresh().then(() => {
        if (active) setLoading(false)
      }).catch((reason: unknown) => {
        if (active) {
          setLoading(false)
          setError(`Could not load tasks: ${message(reason)}`)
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
  }, [refresh])

  function notifyOtherTabs() {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('life-dashboard-tasks')
      channel.postMessage('changed')
      channel.close()
    }
  }

  async function perform(action: () => Promise<void>, closeEditor = false) {
    setBusy(true)
    setError('')
    try {
      await action()
      await refresh()
      notifyOtherTabs()
      if (closeEditor) setEditor(undefined)
    } catch (reason) {
      setError(`Could not update tasks: ${message(reason)}`)
      try {
        await refresh()
      } catch (refreshError) {
        setError(`Could not update or reload tasks: ${message(reason)}; ${message(refreshError)}`)
      }
    } finally {
      setBusy(false)
    }
  }

  function openEditor(next: TaskEditorTarget) {
    setError('')
    setEditor(next)
  }

  async function openFuture(task: TaskWithSubtasks) {
    if (!task.rootId) {
      setError('This task is not recurring.')
      return
    }
    try {
      const series = (await db.getAllFromIndex('taskSeries', 'by-root', task.rootId)).find((item) => !item.endsBefore)
      if (!series) throw new Error('This recurring series has ended.')
      const cutoff = addDays(localDate(settings.timezone), 1)
      const next = tasks.filter((item) => item.seriesId === series.id && item.occurrenceKey && displayedDue(item, settings.timezone).date >= cutoff)
        .sort((a, b) => a.occurrenceKey!.localeCompare(b.occurrenceKey!))[0]?.occurrenceKey
      const date = next ?? (series.anchorDate >= cutoff ? series.anchorDate : series.nextDate)
      openEditor({ kind: 'future', series, date })
    } catch (reason) {
      setError(`Could not open the schedule: ${message(reason)}`)
    }
  }

  const tagOptions = useMemo(() => {
    const tags = new Map<string, NamedValue>()
    for (const task of tasks) {
      task.tagIds.forEach((id, index) => {
        const name = task.tags[index]
        if (name && !tags.has(id)) tags.set(id, { id, name })
      })
    }
    if (selectedTag && !tags.has(selectedTag.id)) tags.set(selectedTag.id, selectedTag)
    return [...tags.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [tasks, selectedTag])
  const shown = useMemo(() => sortAndFilter(tasks, filter, sort, settings.timezone, now, selectedTag?.id), [tasks, filter, sort, settings.timezone, now, selectedTag])
  const activeTasks = shown.filter((task) => task.status !== 'completed')
  const completedTasks = shown.filter((task) => task.status === 'completed')
  const filterOptions: { value: Filter; label: string }[] = [
    { value: 'all', label: 'All tasks' }, { value: 'today', label: 'Today' },
    { value: 'upcoming', label: 'Upcoming' }, { value: 'overdue', label: 'Overdue' },
  ]
  const selectedLabel = filterOptions.find((option) => option.value === filter)?.label ?? 'Tasks'
  const date = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: settings.timezone }).format(new Date(now))

  return (
    <section ref={pageRef} className="tasks-page">
      <div className="tasks-heading">
        <div><div className="eyebrow">{date}</div><h1>My tasks</h1><p className="subtitle">A little progress adds up.</p></div>
        <button className="primary-add" onClick={() => openEditor({ kind: 'new' })} disabled={busy}><Icon name="plus" /> New task</button>
      </div>
      {error && !editor && <div role="alert" className="alert error task-error">{error}<button className="close" onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
      {editor && (
        <TaskEditor
          key={editor.kind === 'task' ? editor.task.id : editor.kind === 'future' ? editor.series.id : 'new'}
          editor={editor} timezone={settings.timezone} suggestions={suggestions} busy={busy} error={error} onClearError={() => setError('')}
          onCancel={() => { setEditor(undefined); setError('') }}
          onSubmit={(draft, frequency, reminder) => perform(async () => {
            if (editor.kind === 'new') await createTask(db, draft, frequency, new Date().toISOString(), reminder)
            else if (editor.kind === 'task') await updateTask(db, editor.task.id, draft, new Date().toISOString(), reminder)
            else {
              if (!frequency) throw new Error('Choose a recurrence.')
              await editFutureSeries(db, editor.series.rootId, draft, frequency)
            }
          }, true)}
        />
      )}
      <button className="quick-add-trigger" onClick={() => openEditor({ kind: 'new' })} disabled={busy}>
        <span className="quick-add-plus"><Icon name="plus" /></span><span>Add a task...</span><span className="quick-add-hint">Quick add</span>
      </button>
      <div className="task-toolbar">
        <div className="task-filters" aria-label="Task filters">
          {filterOptions.map((option) => (
            <button key={option.value} type="button" className={filter === option.value ? 'filter active' : 'filter'}
              aria-pressed={filter === option.value} onClick={() => {
                setFilter(option.value)
                setVisible(25)
                setCompletedVisible(25)
              }}>{option.label}</button>
          ))}
        </div>
        <label className="task-tag-filter"><Icon name="tag" /><span className="sr-only">Filter by tag</span>
          <select value={selectedTag?.id ?? ''} onChange={(event) => {
            setSelectedTag(tagOptions.find((tag) => tag.id === event.target.value) ?? null)
            setVisible(25)
            setCompletedVisible(25)
          }}>
            <option value="">All tags</option>
            {tagOptions.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
          </select>
        </label>
        <label className="task-sort"><Icon name="sort" /><span className="sr-only">Sort by</span>
          <select value={sort} onChange={(event) => {
            const value = event.target.value
            if (value === 'due' || value === 'priority' || value === 'created') setSort(value)
          }}>
            <option value="due">Due date</option><option value="priority">Priority</option><option value="created">Creation date</option>
          </select>
        </label>
      </div>
      <div className="list-heading"><span>{selectedLabel}</span>{!loading && <span>{shown.length} {shown.length === 1 ? 'task' : 'tasks'}</span>}</div>
      {loading ? <p role="status" className="loading-tasks">Loading tasks{progress ? ` (${progress} occurrences checked)` : ''}…</p> : (
        shown.length === 0
          ? <div className="task-empty"><span className="empty-illustration"><Icon name="checklist" /></span>
              <h2>{filter === 'all' && !selectedTag ? 'A clear space to start' : 'Nothing here right now'}</h2>
              <p>{filter === 'all' && !selectedTag ? 'Capture what is on your mind, one task at a time.' : 'Try another view or tag, or add a new task.'}</p>
              {filter === 'all' && !selectedTag && <button className="empty-add" onClick={() => openEditor({ kind: 'new' })}>+ Add your first task</button>}
            </div>
          : (() => {
                const renderTask = (task: TaskWithSubtasks) => {
                const due = displayedDue(task, settings.timezone)
                const overdue = isOverdue(task, settings.timezone, now)
                return <article className={task.status === 'completed' ? 'task-card completed' : 'task-card'} key={task.id}>
                  <div className="task-card-main">
                    <button className="task-check" disabled={busy} aria-label={`${task.status === 'completed' ? 'Reopen' : 'Complete'} ${task.title}`}
                      onClick={() => perform(() => updateTask(db, task.id, { ...task, status: task.status === 'completed' ? 'todo' : 'completed' }))}>
                      {task.status === 'completed' && <Icon name="check" />}
                    </button>
                    <div className="task-details">
                      <div className="task-title-row"><h2>{task.title}</h2>{task.priority !== 'medium' && <span className={`priority ${task.priority}`}><Icon name="flag" />{task.priority}</span>}</div>
                      {task.description && <p className="task-description">{task.description}</p>}
                      <div className="task-meta">
                        {task.status !== 'todo' && <span>{statusNames[task.status]}</span>}
                        {task.rootId && <span><Icon name="repeat" />Recurring</span>}
                        {task.reminder?.state === 'pending' && <span><Icon name="reminders" />Reminder set</span>}
                        {task.tags.map((tag) => <button type="button" className="tag-label" key={normalizeName(tag)}
                          aria-label={`Filter by tag ${tag}`} onClick={() => {
                            setSelectedTag({ id: normalizeName(tag), name: tag })
                            setVisible(25)
                            setCompletedVisible(25)
                          }}><Icon name="tag" />{tag}</button>)}
                      </div>
                      {task.subtasks.length > 0 && <ul className="subtask-list">{task.subtasks.map((subtask) => (
                        <li key={subtask.id}><label><input type="checkbox" checked={subtask.completed} disabled={busy}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked
                            void perform(() => updateTask(db, task.id, { ...task, subtasks: task.subtasks.map((item) => item.id === subtask.id ? { ...item, completed: checked } : item) }))
                          }} />{subtask.title}</label></li>
                      ))}</ul>}
                    </div>
                  </div>
                  <div className="task-card-right">
                  {due.date && <span className={overdue ? 'task-due overdue-label' : 'task-due'} title={`${due.date}${due.time ? ` ${due.time}` : ''}`}>
                    {formatDueDate(due.date, settings.timezone, now)}{due.time && ` · ${due.time}`}{overdue && ' · Overdue'}
                  </span>}
                  <details className="task-actions"><summary aria-label={`Actions for ${task.title}`} title="Task actions"><Icon name="more" /></summary>
                    <div className="task-menu" onClick={(event) => {
                      const menu = event.currentTarget.closest('details')
                      if (menu) menu.open = false
                    }}>
                      <button onClick={() => openEditor({ kind: 'task', task })} disabled={busy}>Edit task</button>
                      {task.rootId && <button onClick={() => void openFuture(task)} disabled={busy}>Edit future schedule</button>}
                      <button className="destructive" disabled={busy} onClick={() => {
                        if (window.confirm(`Delete "${task.title}"${task.rootId ? ' for this occurrence' : ''}?`)) void perform(() => deleteTask(db, task.id, 'one', settings.timezone))
                      }}>Delete {task.rootId ? 'occurrence' : 'task'}</button>
                      {task.rootId && <>
                        <button className="destructive" disabled={busy} onClick={() => {
                          if (window.confirm('Delete this and all later occurrences, including completed ones? This cannot be undone.')) void perform(() => deleteTask(db, task.id, 'future', settings.timezone))
                        }}>Delete this and future</button>
                        <button className="destructive" disabled={busy} onClick={() => {
                          if (window.confirm('Delete the entire series, including its history? This cannot be undone.')) void perform(() => deleteTask(db, task.id, 'series', settings.timezone))
                        }}>Delete entire series</button>
                      </>}
                    </div>
                  </details>
                  </div>
                </article>
                }
                return <>
                  {activeTasks.length > 0 && <div className="task-list">
                    {activeTasks.slice(0, visible).map(renderTask)}
                    {visible < activeTasks.length && <button className="show-more" onClick={() => setVisible((count) => count + 25)}>Show more ({activeTasks.length - visible} remaining)</button>}
                  </div>}
                  {completedTasks.length > 0 && <section className="completed-section">
                    <button className="completed-toggle" type="button" aria-expanded={completedExpanded}
                      aria-controls="completed-task-list" onClick={() => setCompletedExpanded((expanded) => !expanded)}>
                      <Icon name="chevron" /> Completed <span>{completedTasks.length}</span>
                    </button>
                    <div id="completed-task-list" className="task-list" hidden={!completedExpanded}>
                      {completedExpanded && completedTasks.slice(0, completedVisible).map(renderTask)}
                      {completedExpanded && completedVisible < completedTasks.length && <button className="show-more" onClick={() => setCompletedVisible((count) => count + 25)}>Show more ({completedTasks.length - completedVisible} remaining)</button>}
                    </div>
                  </section>}
                </>
              })()
      )}
      <p className="task-hint">Recurring tasks show missed occurrences and at least the next 90 days, with one upcoming occurrence where possible. Browsing the calendar may add later occurrences. Times use {settings.timezone}.</p>
    </section>
  )
}
