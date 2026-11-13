import type { FocusSession } from '../focus/focusTimer'
import {
  calculateSessionScore,
  type SessionScoreSummary,
} from '../focus/sessionScoring'

export interface DailyFocusTotal {
  date: string
  seconds: number
}

function localDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function contributesFocusTime(session: FocusSession): boolean {
  return session.status !== 'in_progress'
    && Number.isSafeInteger(session.duration_seconds)
    && session.duration_seconds >= 0
}

export function getFocusSeconds(sessions: FocusSession[]): number {
  return sessions.reduce((total, session) => (
    total + (contributesFocusTime(session) ? session.duration_seconds : 0)
  ), 0)
}

export function buildDailyFocusTotals(
  sessions: FocusSession[],
  days: number,
  anchorDate = new Date(),
): DailyFocusTotal[] {
  const totals = new Map<string, number>()
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() - offset)
    totals.set(localDateKey(date), 0)
  }
  for (const session of sessions) {
    if (!contributesFocusTime(session)) continue
    const key = localDateKey(new Date(session.started_at))
    if (totals.has(key)) totals.set(key, (totals.get(key) ?? 0) + session.duration_seconds)
  }
  return [...totals].map(([date, seconds]) => ({ date, seconds }))
}

export function getRangeStart(days: number, anchorDate = new Date()): Date | null {
  if (days <= 0) return null
  const start = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate())
  start.setDate(start.getDate() - (days - 1))
  return start
}

export function formatReportDuration(totalSeconds: number): string {
  const minutes = Math.floor(Math.max(0, totalSeconds) / 60)
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  if (hours > 0) return `${hours}h ${remainingMinutes}m`
  return `${minutes}m`
}

export function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`
  }
  return `${seconds}s`
}

export function resolveSessionReportMetrics(
  session: FocusSession,
  localReportsMap: Record<string, SessionScoreSummary> = {},
): SessionScoreSummary | null {
  if (session.status === 'in_progress') return null

  const localSummary = localReportsMap[session.id]
  if (localSummary) {
    return localSummary
  }

  return calculateSessionScore({
    sessionId: session.id,
    status: session.status,
    durationSeconds: session.duration_seconds,
    telemetry: {
      focusedSeconds: session.focused_seconds ?? 0,
      distractedSeconds: session.distracted_seconds ?? 0,
      notDetectedSeconds: session.not_detected_seconds ?? 0,
      unavailableSeconds: session.unavailable_seconds ?? 0,
      identityAlertCount: session.identity_alert_count ?? 0,
      blockedAttemptCount: session.blocked_attempt_count ?? 0,
    },
    completedAt: session.ended_at ?? session.started_at,
  })
}
