import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deleteDB } from 'idb'
import { deviceTimezone, getOrCreateSettings, isValidTimezone, openDatabase, saveSettings } from './database'

afterEach(async () => {
  vi.restoreAllMocks()
  await deleteDB('life-dashboard')
})

describe('settings persistence', () => {
  it('initializes settings once and restores them after reopening', async () => {
    const first = await openDatabase()
    const settings = await getOrCreateSettings(first)
    await saveSettings(first, { ...settings, theme: 'dark', timezone: 'Asia/Kolkata' })
    first.close()

    const reopened = await openDatabase()
    expect(await getOrCreateSettings(reopened)).toEqual({
      id: 'settings',
      theme: 'dark',
      timezone: 'Asia/Kolkata',
      weekStartsOn: 'monday',
    })
    reopened.close()
  })

  it('rejects invalid time zones without overwriting saved settings', async () => {
    const db = await openDatabase()
    const settings = await getOrCreateSettings(db)
    expect(isValidTimezone('not/a-zone')).toBe(false)
    await expect(saveSettings(db, { ...settings, timezone: 'not/a-zone' })).rejects.toThrow()
    expect(await getOrCreateSettings(db)).toEqual(settings)
    db.close()
  })

  it('initializes a single settings record when two connections start together', async () => {
    const first = await openDatabase()
    const second = await openDatabase()
    const [one, two] = await Promise.all([getOrCreateSettings(first), getOrCreateSettings(second)])
    expect(one).toEqual(two)
    expect(await first.count('settings')).toBe(1)
    first.close()
    second.close()
  })

  it('detects changes to the device time zone and rejects invalid browser values', () => {
    const options = Intl.DateTimeFormat().resolvedOptions()
    const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    resolved.mockReturnValue({ ...options, timeZone: 'Asia/Kolkata' })
    expect(deviceTimezone()).toBe('Asia/Kolkata')
    resolved.mockReturnValue({ ...options, timeZone: 'America/New_York' })
    expect(deviceTimezone()).toBe('America/New_York')
    resolved.mockReturnValue({ ...options, timeZone: 'invalid' })
    expect(() => deviceTimezone()).toThrow('valid device time zone')
  })
})
