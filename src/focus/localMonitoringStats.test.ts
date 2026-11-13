import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addLocalMonitoringSeconds,
  LOCAL_MONITORING_STATS_KEY_PREFIX,
  readLocalMonitoringStats,
} from './localMonitoringStats'

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('browser-local webcam monitoring statistics', () => {
  it('records only classified durations under the current user key', () => {
    addLocalMonitoringSeconds('user-a', 'focused', 12)
    addLocalMonitoringSeconds('user-a', 'distracted', 4)
    addLocalMonitoringSeconds('user-a', 'not_detected', 3)
    addLocalMonitoringSeconds('user-a', 'checking', 100)

    expect(readLocalMonitoringStats('user-a')).toEqual({
      focusedSeconds: 12,
      distractedSeconds: 4,
      faceMissingSeconds: 3,
    })
    expect(readLocalMonitoringStats('user-b')).toEqual({
      focusedSeconds: 0,
      distractedSeconds: 0,
      faceMissingSeconds: 0,
    })
    expect(storage.has(`${LOCAL_MONITORING_STATS_KEY_PREFIX}user-a`)).toBe(true)
  })

  it('rejects malformed local statistics instead of presenting them as valid data', () => {
    storage.set(`${LOCAL_MONITORING_STATS_KEY_PREFIX}user-a`, '{"focusedSeconds":-1}')
    expect(() => readLocalMonitoringStats('user-a')).toThrow('invalid')
  })
})
