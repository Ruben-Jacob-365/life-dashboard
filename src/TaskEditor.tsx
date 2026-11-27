import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { Icon, type IconName } from './Icon'
import { newId } from './ids'
import { addDays, displayedDue, localDate } from './task-date'
import { normalizeName, seriesDraftAt } from './tasks'
import type { NamedValue, TaskDraft, TaskFrequency, TaskReminderInput, TaskSeries, TaskWithSubtasks } from './task-types'

export type TaskEditorTarget =
  | { kind: 'new' }
  | { kind: 'task'; task: TaskWithSubtasks }
  | { kind: 'future'; series: TaskSeries; date: string }

type Panel = 'date' | 'reminder' | 'priority' | 'tags' | 'repeat' | 'description' | 'subtasks' | 'status'

const tools: { id: Panel; label: string; icon: IconName }[] = [
  { id: 'date', label: 'Due date', icon: 'calendar' },
  { id: 'reminder', label: 'Reminder', icon: 'reminders' },
  { id: 'priority', label: 'Priority', icon: 'flag' },
  { id: 'tags', label: 'Tags', icon: 'tag' },
  { id: 'repeat', label: 'Repeat', icon: 'repeat' },
  { id: 'description', label: 'Description', icon: 'note' },
  { id: 'subtasks', label: 'Subtasks', icon: 'checklist' },
  { id: 'status', label: 'Status', icon: 'status' },
]

function initialDraft(editor: TaskEditorTarget, timezone: string): TaskDraft {
  if (editor.kind === 'new') {
    return {
      title: '', description: '', dueDate: '', dueTime: '', timezone,
      priority: 'none', status: 'todo', category: '', tags: [], subtasks: [],
    }
  }
  const source = editor.kind === 'task' ? editor.task : seriesDraftAt(editor.series, editor.date)
  const due = displayedDue(source, timezone)
  return { ...source, dueDate: due.date, dueTime: due.time, timezone, subtasks: source.subtasks.map((item) => ({ ...item })) }
}

export function taskDraftForSave(editor: TaskEditorTarget, draft: TaskDraft, initialDue: { date: string; time: string }): TaskDraft {
  if (editor.kind === 'task' && draft.dueDate === initialDue.date && draft.dueTime === initialDue.time) {
    return { ...draft, dueDate: editor.task.dueDate, dueTime: editor.task.dueTime, timezone: editor.task.timezone }
  }
  return draft
}

export function TaskEditor({ editor, timezone, suggestions, busy, error, onClearError, onCancel, onSubmit }: {
  editor: TaskEditorTarget
  timezone: string
  suggestions: { categories: NamedValue[]; tags: NamedValue[] }
  busy: boolean
  error: string
  onClearError: () => void
  onCancel: () => void
  onSubmit: (draft: TaskDraft, frequency: TaskFrequency | null, reminder: TaskReminderInput | null | undefined) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<TaskDraft>(() => initialDraft(editor, timezone))
  const [editorTimezone] = useState(timezone)
  const initialDue = useRef({ date: draft.dueDate, time: draft.dueTime })
  const [tagsText, setTagsText] = useState(() => initialDraft(editor, timezone).tags.join(', '))
  const [frequency, setFrequency] = useState<TaskFrequency | 'none'>(editor.kind === 'future' ? editor.series.frequency : 'none')
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [panel, setPanel] = useState<Panel>()
  const initialReminder = useRef((() => {
    if (editor.kind !== 'task' || !editor.task.reminder) return { date: '', time: '' }
    const local = Temporal.Instant.from(editor.task.reminder.scheduledAt).toZonedDateTimeISO(editorTimezone)
    return { date: local.toPlainDate().toString(), time: local.toPlainTime().toString({ smallestUnit: 'minute' }) }
  })())
  const [reminderDate, setReminderDate] = useState(initialReminder.current.date)
  const [reminderTime, setReminderTime] = useState(initialReminder.current.time)
  const reminderTouched = useRef(!!initialReminder.current.date || !!initialReminder.current.time)

  function openPanel(next: Panel) {
    if (panel === next) {
      setPanel(undefined)
      return
    }
    if (next === 'reminder' && !reminderTouched.current && draft.dueDate) {
      setReminderDate(draft.dueDate)
      setReminderTime(draft.dueTime)
      reminderTouched.current = true
    }
    setPanel(next)
  }

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const previousFocus = document.activeElement
    element.showModal()
    titleInput.current?.focus()
    return () => {
      if (element.open) element.close()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (editorTimezone !== timezone) return
    const changed = reminderDate !== initialReminder.current.date || reminderTime !== initialReminder.current.time
    const reminder = !changed ? undefined : !reminderDate && !reminderTime ? null : { date: reminderDate, time: reminderTime, timezone: editorTimezone }
    const value = taskDraftForSave(editor, draft, initialDue.current)
    void onSubmit({ ...value, tags: tagsText.split(',').map((tag) => tag.trim()).filter(Boolean) }, frequency === 'none' ? null : frequency, reminder)
  }

  function addSubtask() {
    if (subtaskTitle.trim()) {
      setDraft({ ...draft, subtasks: [...draft.subtasks, { id: newId(), title: subtaskTitle.trim(), completed: false }] })
      setSubtaskTitle('')
    }
  }

  const heading = editor.kind === 'new' ? 'New task' : editor.kind === 'future' ? 'Edit future schedule' : 'Edit task'
  const selected: Record<Panel, boolean> = {
    date: !!draft.dueDate, reminder: !!reminderDate || !!reminderTime, priority: draft.priority !== 'none', tags: !!tagsText.trim(),
    repeat: frequency !== 'none', description: !!draft.description,
    subtasks: draft.subtasks.length > 0, status: draft.status !== 'todo',
  }

  return (
    <dialog ref={dialog} className="quick-dialog" aria-labelledby="quick-dialog-heading"
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); if (!busy) onCancel() } }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
      <form className="quick-compose" autoComplete="off" onSubmit={submit} onInput={onClearError} onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('button[type="button"]')) onClearError()
      }}>
        <div className="quick-heading"><span id="quick-dialog-heading">{heading}</span>
          <button type="button" className="quick-close" onClick={onCancel} disabled={busy} aria-label="Close task editor"><Icon name="close" /></button>
        </div>
        {editor.kind !== 'new' && <p className="quick-context">{editor.kind === 'future'
          ? 'Changes apply to future occurrences; history and individual edits stay intact.'
          : editor.task.rootId ? 'Changes apply only to this occurrence.' : 'Update this task.'}</p>}
        <label className="sr-only" htmlFor="quick-title">Task name</label>
        <input ref={titleInput} id="quick-title" className="quick-title" autoComplete="off" autoCorrect="off" spellCheck={false} required maxLength={200} placeholder="What would you like to do?"
          value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        {error && <div role="alert" className="quick-error">{error}</div>}
        {editorTimezone !== timezone && <div role="alert" className="quick-error">Your device's time zone changed. Close and reopen this editor before saving.</div>}
        {panel && <div className="quick-panel">
          {panel === 'date' && <>
            <div className="quick-panel-title">When is it due?</div>
            <div className="quick-date-presets">
              <button type="button" onClick={() => setDraft({ ...draft, dueDate: localDate(editorTimezone) })}>Today</button>
              <button type="button" onClick={() => setDraft({ ...draft, dueDate: addDays(localDate(editorTimezone), 1) })}>Tomorrow</button>
              <button type="button" onClick={() => setDraft({ ...draft, dueDate: '', dueTime: '' })}>No date</button>
            </div>
            <div className="quick-field-row">
              <label>Due date<input type="date" value={draft.dueDate} onChange={(event) => setDraft({ ...draft, dueDate: event.target.value })} /></label>
              <label>Time <span>optional</span><input type="time" value={draft.dueTime} onChange={(event) => setDraft({ ...draft, dueTime: event.target.value })} /></label>
            </div>
            <p className="quick-help">Daylight-saving gaps move forward; repeated times use the earlier instant.</p>
          </>}
          {panel === 'reminder' && <>
            <div className="quick-panel-title">Task reminder</div>
            <div className="quick-field-row">
              <label>Reminder date<input type="date" value={reminderDate} onChange={(event) => { reminderTouched.current = true; setReminderDate(event.target.value) }} /></label>
              <label>Reminder time<input type="time" value={reminderTime} onChange={(event) => { reminderTouched.current = true; setReminderTime(event.target.value) }} /></label>
            </div>
            <button type="button" className="quick-small-button" onClick={() => { reminderTouched.current = true; setReminderDate(''); setReminderTime('') }}>Remove reminder</button>
            <p className="quick-help">Alerts work while the app is open; missed reminders appear when you return. For recurring tasks, set a reminder on an individual occurrence.</p>
            {editor.kind === 'task' && editor.task.reminder?.state === 'dismissed' && <p className="quick-help">This reminder was dismissed. Change its date or time to set a new one.</p>}
          </>}
          {panel === 'priority' && <>
            <div className="quick-panel-title">Priority</div>
            <div className="quick-choices">{(['none', 'low', 'medium', 'high'] as const).map((value) =>
              <button type="button" key={value} className={draft.priority === value ? 'chosen' : ''} aria-pressed={draft.priority === value}
                onClick={() => setDraft({ ...draft, priority: value })}>{value === 'none' ? 'No priority' : value}</button>)}</div>
          </>}
          {panel === 'tags' && <div>
            <label className="quick-label">Tags <span>separate with commas</span>
              <input autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="e.g. work, errands" value={tagsText} onChange={(event) => setTagsText(event.target.value)} />
            </label>
            {suggestions.tags.length > 0 && <div className="tag-suggestions">
              <span>Existing tags:</span>
              {suggestions.tags.map((tag) => {
                const selected = tagsText.split(',').some((value) => normalizeName(value) === tag.id)
                return <button type="button" key={tag.id} disabled={selected} onClick={() => {
                  const values = tagsText.split(',').map((value) => value.trim()).filter(Boolean)
                  setTagsText([...values, tag.name].join(', '))
                }}>{tag.name}</button>
              })}
            </div>}
          </div>}
          {panel === 'repeat' && <label className="quick-label">Repeat
            <select value={frequency} onChange={(event) => {
              const value = event.target.value
              if (value === 'none' || value === 'daily' || value === 'weekly' || value === 'monthly') {
                setFrequency(value)
                if (value !== 'none') setDraft({ ...draft, status: 'todo' })
              }
            }}>
              {editor.kind === 'new' && <option value="none">Does not repeat</option>}
              <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select>
            <small>A due date is required. Monthly tasks use the last day when needed.</small>
          </label>}
          {panel === 'description' && <label className="quick-label">Description
            <textarea autoComplete="off" autoCorrect="off" spellCheck={false} rows={3} placeholder="Add a note..." value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          </label>}
          {panel === 'subtasks' && <div>
            <label className="quick-label" htmlFor="quick-subtask">Subtasks</label>
            <div className="subtask-entry"><input id="quick-subtask" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="Add a subtask" value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addSubtask() } }} />
              <button type="button" className="quick-small-button" onClick={addSubtask}>Add</button></div>
            {draft.subtasks.length > 0 && <ul className="subtask-list">{draft.subtasks.map((subtask) => (
              <li key={subtask.id}><label><input type="checkbox" checked={subtask.completed} onChange={(event) => setDraft({ ...draft, subtasks: draft.subtasks.map((item) => item.id === subtask.id ? { ...item, completed: event.target.checked } : item) })} />{subtask.title}</label>
                <button type="button" className="remove-subtask" aria-label={`Remove ${subtask.title}`} onClick={() => setDraft({ ...draft, subtasks: draft.subtasks.filter((item) => item.id !== subtask.id) })}>Remove</button></li>
            ))}</ul>}
          </div>}
          {panel === 'status' && <label className="quick-label">Status
            <select value={draft.status} disabled={editor.kind === 'future' || (editor.kind === 'new' && frequency !== 'none')} onChange={(event) => {
              const value = event.target.value
              if (value === 'todo' || value === 'in-progress' || value === 'completed') setDraft({ ...draft, status: value })
            }}><option value="todo">To Do</option><option value="in-progress">In Progress</option><option value="completed">Completed</option></select>
            {(editor.kind === 'future' || (editor.kind === 'new' && frequency !== 'none')) && <small>New recurring occurrences start as To Do.</small>}
          </label>}
        </div>}
        <div className="quick-summary">
          {draft.dueDate && <span><Icon name="calendar" />{draft.dueDate}{draft.dueTime && ` · ${draft.dueTime}`}</span>}
          {reminderDate && reminderTime && <span><Icon name="reminders" />{reminderDate} · {reminderTime}</span>}
          {draft.priority !== 'none' && <span><Icon name="flag" />{draft.priority}</span>}
          {tagsText.trim() && <span><Icon name="tag" />{tagsText}</span>}
          {frequency !== 'none' && <span><Icon name="repeat" />{frequency}</span>}
          {draft.subtasks.length > 0 && <span><Icon name="checklist" />{draft.subtasks.length} {draft.subtasks.length === 1 ? 'subtask' : 'subtasks'}</span>}
        </div>
        <div className="quick-footer">
          <div className="quick-tools" aria-label="Optional task details">
            {tools.filter((tool) => !(tool.id === 'repeat' && editor.kind === 'task') && !(tool.id === 'reminder' && editor.kind === 'future')).map((tool) =>
              <button key={tool.id} type="button" title={tool.label} aria-label={tool.label} aria-expanded={panel === tool.id}
                className={`quick-tool${panel === tool.id ? ' active' : ''}${selected[tool.id] ? ' selected' : ''}`}
                onClick={() => openPanel(tool.id)}><Icon name={tool.icon} /></button>)}
          </div>
          <button className="quick-submit" type="submit" disabled={busy || editorTimezone !== timezone}>{busy ? 'Saving…' : editor.kind === 'new' ? 'Add task' : 'Save changes'}</button>
        </div>
      </form>
    </dialog>
  )
}
