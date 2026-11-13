import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultStrictFocusPreferences,
  createStrictDefaultDistractionSettings,
  isMissingSchemaError,
  parseStrictFocusPreferencesObject,
  readCachedStrictFocusPreferences,
  writeCachedStrictFocusPreferences,
} from './strictFocusPreferences'

describe('strictFocusPreferences', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
      removeItem: (key: string) => store.delete(key),
    })
  })

  it('creates strict default distraction settings with blocked categories enabled by default', () => {
    const defaults = createStrictDefaultDistractionSettings()
    expect(defaults.enabled).toBe(true)
    expect(defaults.categories.length).toBeGreaterThan(0)
    for (const category of defaults.categories) {
      for (const site of category.sites) {
        expect(site.enabled).toBe(true)
      }
    }
  })

  it('detects missing remote schema / cache errors (PGRST204, PGRST205, 42P01)', () => {
    expect(
      isMissingSchemaError({
        code: 'PGRST205',
        message: "Could not find the table 'public.coding_mode_settings' in the schema cache",
      }),
    ).toBe(true)
    expect(
      isMissingSchemaError({
        code: 'PGRST204',
        message: "Could not find the 'onboarding_completed' column of 'user_settings'",
      }),
    ).toBe(true)
    expect(
      isMissingSchemaError({
        code: '23505',
        message: 'duplicate key value violates unique constraint',
      }),
    ).toBe(false)
  })

  it('persists and restores account-scoped strict focus preferences across logins', () => {
    const prefs = createDefaultStrictFocusPreferences()
    prefs.onboardingCompleted = true
    prefs.onboardingAgreedAt = '2026-11-11T09:00:00.000Z'
    prefs.cameraConsentGranted = true

    writeCachedStrictFocusPreferences('user-123', prefs)

    const restored = readCachedStrictFocusPreferences('user-123')
    expect(restored).not.toBeNull()
    expect(restored?.onboardingCompleted).toBe(true)
    expect(restored?.onboardingAgreedAt).toBe('2026-11-11T09:00:00.000Z')
    expect(restored?.cameraConsentGranted).toBe(true)
    expect(restored?.codingMode.permitted_sites.length).toBeGreaterThan(0)
    expect(readCachedStrictFocusPreferences('other-user')).toBeNull()
  })

  it('validates and sanitizes raw preferences objects safely', () => {
    const parsed = parseStrictFocusPreferencesObject({
      onboardingCompleted: true,
      onboardingAgreedAt: '2026-11-11T10:00:00.000Z',
      cameraConsentGranted: false,
      codingMode: {
        enabled: true,
        permitted_sites: [{ id: 'gh', domain: 'github.com', enabled: true }],
      },
    })
    expect(parsed?.onboardingCompleted).toBe(true)
    expect(parsed?.cameraConsentGranted).toBe(false)
    expect(parsed?.codingMode.enabled).toBe(true)
    expect(parsed?.codingMode.permitted_sites).toEqual([
      { id: 'gh', domain: 'github.com', enabled: true },
    ])
  })
})

