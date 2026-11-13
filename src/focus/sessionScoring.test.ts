import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  calculateSessionScore,
  getStarRatingForPercentage,
  readActiveSessionTelemetry,
  persistActiveSessionTelemetry,
  saveSessionReportRecord,
} from './sessionScoring'

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('deterministic focus session scoring and star rewards', () => {
  it('maps focus percentages to the 5 star tiers deterministically', () => {
    expect(getStarRatingForPercentage(100)).toBe(5)
    expect(getStarRatingForPercentage(90)).toBe(5)
    expect(getStarRatingForPercentage(89.99)).toBe(4)
    expect(getStarRatingForPercentage(80)).toBe(4)
    expect(getStarRatingForPercentage(79.9)).toBe(3)
    expect(getStarRatingForPercentage(65)).toBe(3)
    expect(getStarRatingForPercentage(64.9)).toBe(2)
    expect(getStarRatingForPercentage(50)).toBe(2)
    expect(getStarRatingForPercentage(49.9)).toBe(1)
    expect(getStarRatingForPercentage(0)).toBe(1)
  })

  it('never treats missing or unavailable camera data as focused time', () => {
    const unmonitored = calculateSessionScore({
      sessionId: 'session-unmonitored',
      status: 'completed',
      durationSeconds: 1500,
      telemetry: {
        focusedSeconds: 0,
        distractedSeconds: 0,
        notDetectedSeconds: 0,
        unavailableSeconds: 0,
        identityAlertCount: 0,
        blockedAttemptCount: 0,
      },
    })

    expect(unmonitored.unavailableSeconds).toBe(1500)
    expect(unmonitored.focusedSeconds).toBe(0)
    expect(unmonitored.isInsufficientData).toBe(true)
    expect(unmonitored.focusPercentage).toBeNull()
    expect(unmonitored.starRating).toBeNull()
    expect(unmonitored.feedback.some((item) => item.includes('Camera monitoring was inactive'))).toBe(true)
  })

  it('calculates focus percentage and penalties from camera states, blocked attempts, and identity alerts', () => {
    const highFocus = calculateSessionScore({
      sessionId: 'session-high',
      status: 'completed',
      durationSeconds: 1000,
      telemetry: {
        focusedSeconds: 950,
        distractedSeconds: 30,
        notDetectedSeconds: 20,
        unavailableSeconds: 0,
        identityAlertCount: 0,
        blockedAttemptCount: 0,
      },
    })
    expect(highFocus.focusPercentage).toBe(95)
    expect(highFocus.starRating).toBe(5)

    const penalized = calculateSessionScore({
      sessionId: 'session-penalized',
      status: 'completed',
      durationSeconds: 1000,
      telemetry: {
        focusedSeconds: 900,
        distractedSeconds: 100,
        notDetectedSeconds: 0,
        unavailableSeconds: 0,
        identityAlertCount: 2, // -6%
        blockedAttemptCount: 3, // -6%
      },
    })
    // 90% base - 6% blocked - 6% identity = 78% -> 3 stars
    expect(penalized.focusPercentage).toBe(78)
    expect(penalized.starRating).toBe(3)
    expect(penalized.feedback.some((item) => item.includes('3 unapproved website navigation attempts'))).toBe(true)
    expect(penalized.feedback.some((item) => item.includes('2 unfamiliar-face warnings'))).toBe(true)
  })

  it('prevents duplicate rewards for the same session ID and isolates telemetry per user/session', () => {
    persistActiveSessionTelemetry('user-1', 'session-abc', {
      focusedSeconds: 120,
      distractedSeconds: 10,
      notDetectedSeconds: 5,
      unavailableSeconds: 0,
      identityAlertCount: 0,
      blockedAttemptCount: 1,
      baselineBlockedCount: 3,
    })

    expect(readActiveSessionTelemetry('user-1', 'session-abc')?.focusedSeconds).toBe(120)
    expect(readActiveSessionTelemetry('user-2', 'session-abc')).toBeNull()

    const summary = calculateSessionScore({
      sessionId: 'session-abc',
      status: 'completed',
      durationSeconds: 135,
      telemetry: readActiveSessionTelemetry('user-1', 'session-abc') ?? {},
    })

    const firstSave = saveSessionReportRecord('user-1', summary)
    expect(firstSave.alreadyRewarded).toBe(false)
    expect(firstSave.saved.starRating).toBe(4)

    const duplicateAttempt = calculateSessionScore({
      sessionId: 'session-abc',
      status: 'completed',
      durationSeconds: 135,
      telemetry: { focusedSeconds: 135 },
    })
    const secondSave = saveSessionReportRecord('user-1', duplicateAttempt)
    expect(secondSave.alreadyRewarded).toBe(true)
    expect(secondSave.saved.starRating).toBe(4)
  })
})

