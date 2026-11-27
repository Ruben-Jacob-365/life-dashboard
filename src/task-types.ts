export type TaskPriority = 'none' | 'low' | 'medium' | 'high'
export type TaskStatus = 'todo' | 'in-progress' | 'completed'
export type TaskFrequency = 'daily' | 'weekly' | 'monthly'

export interface TaskDraft {
  title: string
  description: string
  dueDate: string
  dueTime: string
  timezone: string
  priority: TaskPriority
  status: TaskStatus
  category: string
  tags: string[]
  subtasks: SubtaskDraft[]
}

export interface SubtaskDraft {
  id: string
  title: string
  completed: boolean
}

export interface TaskReminder {
  scheduledAt: string
  state: 'pending' | 'dismissed'
  notifiedAt: string | null
}

export interface TaskReminderInput {
  date: string
  time: string
  timezone: string
}

export interface TaskRecord {
  id: string
  title: string
  description: string
  dueDate: string
  dueTime: string
  timezone: string
  priority: TaskPriority
  status: TaskStatus
  categoryId: string
  category: string
  tagIds: string[]
  tags: string[]
  createdAt: string
  updatedAt: string
  completedAt: string | null
  seriesId?: string
  rootId?: string
  occurrenceKey?: string
  scheduledDate?: string
  scheduledTime?: string
  scheduledTimezone?: string
  overridden: boolean
  deleted: boolean
  reminder?: TaskReminder
}

export interface SubtaskRecord extends SubtaskDraft {
  taskId: string
  position: number
}

export interface TaskSeries {
  id: string
  rootId: string
  frequency: TaskFrequency
  anchorDate: string
  nextDate: string
  endsBefore: string | null
  template: TaskDraft
  wallConversions?: { from: string; to: string }[]
  excludedDates?: string[]
  createdAt: string
}

export interface NamedValue {
  id: string
  name: string
}

export interface TaskWithSubtasks extends TaskRecord {
  subtasks: SubtaskDraft[]
}
