import { describe, expect, it } from 'vitest'
import type { FocusSession } from '../focus/focusTimer'
import {
  buildDailyFocusTotals,
  formatDurationSeconds,
  formatReportDuration,
  getFocusSeconds,
  getRangeStart,
  resolveSessionReportMetrics,
} from './reporting'

function makeSession(
  id: string,
  startedAt: string,
  durationSeconds: number,
  status: FocusSession['status'] = 'completed',
): FocusSession {
  return {
    id,
    user_id: 'user',
    started_at: startedAt,
    ended_at: null,
    status,
    duration_seconds: durationSeconds,
  }
}

describe('recorded focus reporting', () => {
  it('aggregates recorded durations by local day and excludes active sessions', () => {
    const anchor = new Date(2026, 10, 7, 12)
    const sessions = [
      makeSession('today', anchor.toISOString(), 1500),
      makeSession('yesterday', new Date(2026, 10, 6, 12).toISOString(), 600, 'abandoned'),
      makeSession('active', anchor.toISOString(), 3600, 'in_progress'),
    ]

    expect(getFocusSeconds(sessions)).toBe(2100)
    expect(buildDailyFocusTotals(sessions, 2, anchor)).toEqual([
      { date: '2026-11-06', seconds: 600 },
      { date: '2026-11-07', seconds: 1500 },
    ])
  })

  it('uses a date range with an inclusive local start day and formats durations', () => {
    const anchor = new Date(2026, 10, 7, 12)
    expect(getRangeStart(7, anchor)?.toDateString()).toBe(new Date(2026, 10, 1).toDateString())
    expect(getRangeStart(0, anchor)).toBeNull()
    expect(formatReportDuration(3660)).toBe('1h 1m')
    expect(formatReportDuration(45)).toBe('0m')
    expect(formatDurationSeconds(125)).toBe('2m 5s')
  })

  it('resolves isolated session-level telemetry and star ratings without mixing global stats', () => {
    const sessionA: FocusSession = {
      ...makeSession('sess-a', '2026-11-11T09:00:00.000Z', 1000, 'completed'),
      focused_seconds: 950,
      distracted_seconds: 30,
      not_detected_seconds: 20,
      unavailable_seconds: 0,
      identity_alert_count: 0,
      blocked_attempt_count: 0,
    }
    const sessionB: FocusSession = {
      ...makeSession('sess-b', '2026-11-11T10:00:00.000Z', 1000, 'completed'),
      focused_seconds: 600,
      distracted_seconds: 200,
      not_detected_seconds: 200,
      unavailable_seconds: 0,
      identity_alert_count: 1,
      blocked_attempt_count: 2,
    }

    const reportA = resolveSessionReportMetrics(sessionA)
    const reportB = resolveSessionReportMetrics(sessionB)

    expect(reportA?.sessionId).toBe('sess-a')
    expect(reportA?.focusPercentage).toBe(95)
    expect(reportA?.starRating).toBe(5)

    expect(reportB?.sessionId).toBe('sess-b')
    expect(reportB?.focusPercentage).toBe(53)
    expect(reportB?.starRating).toBe(2)

    const sessionC: FocusSession = {
      ...makeSession('sess-c', '2026-11-11T11:00:00.000Z', 1500, 'completed'),
      focused_seconds: 0,
      distracted_seconds: 0,
      not_detected_seconds: 0,
      unavailable_seconds: 1500,
    }
    const reportC = resolveSessionReportMetrics(sessionC)
    expect(reportC?.sessionId).toBe('sess-c')
    expect(reportC?.isInsufficientData).toBe(true)
    expect(reportC?.starRating).toBeNull()
    expect(reportC?.focusPercentage).toBeNull()
  })
})
