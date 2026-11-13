import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FOCUS_SETTINGS,
  createFinishedSessionPatch,
  createRunningTimer,
  formatRemainingTime,
  getElapsedSeconds,
  getDurationMs,
  getRemainingMs,
  isStoredTimerState,
  makeStoredTimerState,
  pauseTimer,
  resumeTimer,
  type TimerState,
} from './focusTimer'

describe('focus timer calculations', () => {
  it('uses the requested default focus and break durations', () => {
    expect(DEFAULT_FOCUS_SETTINGS).toEqual({
      focus_duration_minutes: 25,
      short_break_minutes: 5,
      long_break_minutes: 15,
    })
    expect(getDurationMs(DEFAULT_FOCUS_SETTINGS, 'focus')).toBe(25 * 60_000)
    expect(getDurationMs(DEFAULT_FOCUS_SETTINGS, 'short_break')).toBe(5 * 60_000)
    expect(getDurationMs(DEFAULT_FOCUS_SETTINGS, 'long_break')).toBe(15 * 60_000)
  })

  it('counts down from an absolute deadline, including after reload', () => {
    const timer: TimerState = {
      mode: 'focus',
      phase: 'running',
      durationMs: 25 * 60_000,
      remainingMs: 25 * 60_000,
      deadlineAt: 50_000,
      sessionId: 'session-1',
      startedAt: new Date(0).toISOString(),
    }

    expect(getRemainingMs(timer, 10_000)).toBe(40_000)
    expect(getRemainingMs(timer, 55_000)).toBe(0)
  })

  it('does not count paused time against the countdown', () => {
    const timer: TimerState = {
      mode: 'focus',
      phase: 'paused',
      durationMs: 60_000,
      remainingMs: 37_000,
      deadlineAt: null,
      sessionId: 'session-1',
      startedAt: new Date(0).toISOString(),
    }

    expect(getRemainingMs(timer, 5_000_000)).toBe(37_000)
  })

  it('starts, pauses, resumes, stops, and completes without counting paused time', () => {
    const startedAt = new Date(1_000).toISOString()
    const started = createRunningTimer('focus', 60_000, 1_000, 'session-1', startedAt)
    expect(started.sessionId).toBe('session-1')
    expect(started.deadlineAt).toBe(61_000)

    const paused = pauseTimer(started, 9_000)
    expect(paused.phase).toBe('paused')
    expect(paused.remainingMs).toBe(52_000)

    const resumed = resumeTimer(paused, 100_000)
    expect(resumed.deadlineAt).toBe(152_000)
    expect(getElapsedSeconds(resumed, 112_000)).toBe(20)

    expect(createFinishedSessionPatch('abandoned', resumed, 112_000)).toEqual({
      status: 'abandoned',
      ended_at: new Date(112_000).toISOString(),
      duration_seconds: 20,
    })
    expect(createFinishedSessionPatch('completed', resumed, 160_000)).toEqual({
      status: 'completed',
      ended_at: new Date(160_000).toISOString(),
      duration_seconds: 60,
    })
  })

  it('formats the visible countdown without rounding down', () => {
    expect(formatRemainingTime(60_001)).toBe('01:01')
    expect(formatRemainingTime(60_000)).toBe('01:00')
    expect(formatRemainingTime(1)).toBe('00:01')
    expect(formatRemainingTime(0)).toBe('00:00')
  })

  it('restores persisted state only for the matching authenticated user', () => {
    const stored = makeStoredTimerState({
      mode: 'focus',
      phase: 'paused',
      durationMs: 60_000,
      remainingMs: 30_000,
      deadlineAt: null,
      sessionId: 'session-1',
      startedAt: new Date(0).toISOString(),
    }, 'user-1')

    expect(isStoredTimerState(stored, 'user-1')).toBe(true)
    expect(isStoredTimerState(stored, 'user-2')).toBe(false)
    expect(isStoredTimerState({ ...stored, remainingMs: -1 }, 'user-1')).toBe(false)
  })
})
