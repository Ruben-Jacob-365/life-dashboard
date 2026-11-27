import { useCallback, useEffect, useRef, useState } from 'react'
import type { Database, Settings } from './database'
import { listHabitViews } from './habits'
import type { HabitView } from './habit-types'
import { listTasks, reconcileTasks } from './tasks'
import type { TaskWithSubtasks } from './task-types'

export function useInsights(db: Database, settings: Settings) {
  const [tasks, setTasks] = useState<TaskWithSubtasks[]>([])
  const [habits, setHabits] = useState<HabitView[]>([])
  const [now, setNow] = useState(() => new Date().toISOString())
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++sequence.current
    try {
      await reconcileTasks(db)
      const [nextTasks, nextHabits] = await Promise.all([listTasks(db), listHabitViews(db, settings)])
      if (request === sequence.current) {
        setTasks(nextTasks)
        setHabits(nextHabits)
        setNow(new Date().toISOString())
        setError('')
        setReady(true)
        setLoading(false)
      }
    } catch (reason) {
      if (request === sequence.current) {
        setError(`Could not load current data: ${reason instanceof Error ? reason.message : 'An unexpected error occurred.'} Displayed data may be out of date.`)
        setLoading(false)
      }
    }
  }, [db, settings])

  useEffect(() => {
    void refresh()
    const channels = typeof BroadcastChannel === 'undefined' ? [] : [
      new BroadcastChannel('life-dashboard-tasks'),
      new BroadcastChannel('life-dashboard-habits'),
    ]
    const reload = () => { void refresh() }
    channels.forEach((channel) => channel.addEventListener('message', reload))
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    const timer = window.setInterval(reload, 60_000)
    return () => {
      sequence.current++
      channels.forEach((channel) => channel.close())
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
      window.clearInterval(timer)
    }
  }, [refresh])

  return { tasks, habits, now, loading, ready, error, refresh }
}
