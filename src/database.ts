import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

export type Theme = 'light' | 'dark'

export interface Settings {
  id: 'settings'
  timezone: string
  theme: Theme
  weekStartsOn: 'monday' | 'sunday'
}

interface LifeDashboardDB extends DBSchema {
  settings: {
    key: 'settings'
    value: Settings
  }
}

export type Database = IDBPDatabase<LifeDashboardDB>

export async function openDatabase(onBlocked?: () => void): Promise<Database> {
  let connection: Database | undefined
  connection = await openDB<LifeDashboardDB>('life-dashboard', 1, {
    upgrade(db) {
      db.createObjectStore('settings', { keyPath: 'id' })
    },
    blocked() {
      onBlocked?.()
    },
    blocking() {
      connection?.close()
      onBlocked?.()
    },
  })
  return connection
}

export function isValidTimezone(timezone: string): boolean {
  if (!timezone || /^[+-]/.test(timezone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
    return true
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

export async function getOrCreateSettings(db: Database): Promise<Settings> {
  const tx = db.transaction('settings', 'readwrite')
  const existing = await tx.store.get('settings')
  if (existing) {
    await tx.done
    return existing
  }
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (!timezone || !isValidTimezone(timezone)) {
    await tx.done
    throw new Error('Your browser did not provide a valid time zone.')
  }
  const settings: Settings = { id: 'settings', timezone, theme: 'light', weekStartsOn: 'monday' }
  await tx.store.add(settings)
  await tx.done
  return settings
}

export async function saveSettings(db: Database, settings: Settings): Promise<void> {
  if (!isValidTimezone(settings.timezone)) {
    throw new Error('Enter a valid IANA time zone, such as Asia/Kolkata.')
  }
  await db.put('settings', settings)
}
