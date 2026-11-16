import { useEffect, useState } from 'react'
import { BarChart3, Camera, ShieldCheck, Timer } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { EmptyState } from '../components/EmptyState'
import { PageHeading } from '../components/PageHeading'
import { StatusMessage } from '../components/StatusMessage'
import { getBlockedAttemptMetrics, type BlockedAttemptEvent } from '../filters/codingModeExtension'
import { isMissingSchemaError } from '../filters/strictFocusPreferences'
import { useFocusSession } from '../focus/FocusSessionContext'
import { readLocalMonitoringStats, type LocalMonitoringStats } from '../focus/localMonitoringStats'
import type { FocusSession } from '../focus/focusTimer'
import { readSessionReportsMap } from '../focus/sessionScoring'
import { getErrorMessage } from '../lib/errorMessage'
import { supabase } from '../lib/supabase'
import {
  buildDailyFocusTotals,
  formatDurationSeconds,
  formatReportDuration,
  getFocusSeconds,
  getRangeStart,
  resolveSessionReportMetrics,
} from '../reports/reporting'

const BASE_SESSION_SELECT = 'id, user_id, started_at, ended_at, status, duration_seconds'
const SESSION_PAGE_SIZE = 500

function isInDateRange(session: FocusSession, rangeStart: Date | null): boolean {
  return rangeStart === null || new Date(session.started_at) >= rangeStart
}

function getOutcomeLabel(status: FocusSession['status']): string {
  if (status === 'completed') return 'Completed'
  if (status === 'in_progress') return 'In progress'
  return 'Stopped / abandoned'
}

function getDateLabel(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

function mondayStart(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const daysSinceMonday = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - daysSinceMonday)
  return start
}

export function ReportsPage() {
  const { user } = useAuth()
  const { openSessionSummary } = useFocusSession()
  const [sessions, setSessions] = useState<FocusSession[]>([])
  const [monitoringStats, setMonitoringStats] = useState<LocalMonitoringStats | null>(null)
  const [blockedEvents, setBlockedEvents] = useState<BlockedAttemptEvent[]>([])
  const [blockedCount, setBlockedCount] = useState<number | null>(null)
  const [blockedEventsUnavailable, setBlockedEventsUnavailable] = useState('')
  const [monitoringStatsUnavailable, setMonitoringStatsUnavailable] = useState('')
  const [rangeDays, setRangeDays] = useState(30)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [reportDate, setReportDate] = useState<Date | null>(null)

  useEffect(() => {
    let active = true
    async function loadReports() {
      if (!user || !supabase) {
        setError('Reports require an authenticated Supabase account.')
        setIsLoading(false)
        return
      }

      try {
        const allSessions: FocusSession[] = []
        let offset = 0
        let useBaseColumnsOnly = false
        while (true) {
          const selectClause = useBaseColumnsOnly ? BASE_SESSION_SELECT : '*'
          const { data, error: queryError } = await supabase
            .from('focus_sessions')
            .select(selectClause)
            .eq('user_id', user.id)
            .order('started_at', { ascending: false })
            .range(offset, offset + SESSION_PAGE_SIZE - 1)
          if (queryError) {
            if (!useBaseColumnsOnly && isMissingSchemaError(queryError)) {
              useBaseColumnsOnly = true
              continue
            }
            throw queryError
          }
          const rows = (data ?? []) as unknown as FocusSession[]
          allSessions.push(...rows)
          if (rows.length < SESSION_PAGE_SIZE) break
          offset += SESSION_PAGE_SIZE
        }
        if (active) {
          setSessions(allSessions)
          setError('')
        }
      } catch (loadError) {
        if (active) {
          setError(`Unable to load your Supabase focus history: ${getErrorMessage(
            loadError,
            'Unexpected error.',
          )}`)
        }
      }

      try {
        const stats = readLocalMonitoringStats(user.id)
        if (active) {
          setMonitoringStats(stats)
          setMonitoringStatsUnavailable('')
        }
      } catch (statsError) {
        if (active) {
          setMonitoringStats(null)
          setMonitoringStatsUnavailable(statsError instanceof Error
            ? statsError.message
            : 'Local webcam statistics are unavailable in this browser.')
        }
      }

      try {
        const metrics = await getBlockedAttemptMetrics(user.id)
        if (active) {
          setBlockedCount(metrics.count)
          setBlockedEvents(metrics.recent)
          setBlockedEventsUnavailable('')
        }
      } catch (metricsError) {
        if (active) {
          setBlockedCount(null)
          setBlockedEvents([])
          setBlockedEventsUnavailable(metricsError instanceof Error
            ? metricsError.message
            : 'Blocked-attempt data is not available from the local Chrome extension.')
        }
      }
      if (active) {
        setReportDate(new Date())
        setIsLoading(false)
      }
    }

    void loadReports()
    return () => {
      active = false
    }
  }, [user])

  const localReportsMap = user ? readSessionReportsMap(user.id) : {}
  const now = reportDate ?? new Date(0)
  const rangeStart = getRangeStart(rangeDays, now)
  const filteredSessions = sessions.filter((session) => isInDateRange(session, rangeStart))
  const totalSeconds = getFocusSeconds(filteredSessions)
  const todayKey = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toDateString()
  const todaySeconds = getFocusSeconds(filteredSessions.filter((session) => (
    new Date(session.started_at).toDateString() === todayKey
  )))
  const startOfWeek = mondayStart(now)
  const weekSeconds = getFocusSeconds(sessions.filter((session) => (
    new Date(session.started_at) >= startOfWeek
  )))
  const completedCount = filteredSessions.filter((session) => session.status === 'completed').length
  const stoppedCount = filteredSessions.filter((session) => session.status === 'abandoned').length
  const dailyTotals = buildDailyFocusTotals(sessions, 7, now)
  const maxDailySeconds = Math.max(...dailyTotals.map((item) => item.seconds), 0)
  const hasMonitoringStats = Boolean(monitoringStats && (
    monitoringStats.focusedSeconds + monitoringStats.distractedSeconds + monitoringStats.faceMissingSeconds > 0
  ))

  return (
    <div className="holo-page-container">
      <PageHeading
        eyebrow="Your activity"
        title="Reports"
        description="Review session-level focus breakdowns, star ratings, and locally available browser activity."
      />
      <div className="info-banner">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>
          Every focus session has its own dedicated telemetry, focus percentage, and star rating tied to its unique Session ID.
          Global browser monitoring totals are shown separately below and are never mixed into individual session scores.
        </span>
      </div>

      {error && <StatusMessage kind="error">{error}</StatusMessage>}

      <section className="report-summary-grid" aria-label="Focus time summary">
        <article className="surface report-summary-card">
          <span>Today</span>
          <strong>{isLoading ? '—' : formatReportDuration(todaySeconds)}</strong>
          <small>Recorded focus time</small>
        </article>
        <article className="surface report-summary-card">
          <span>This week</span>
          <strong>{isLoading ? '—' : formatReportDuration(weekSeconds)}</strong>
          <small>Monday through today</small>
        </article>
        <article className="surface report-summary-card">
          <span>Completed</span>
          <strong>{isLoading ? '—' : completedCount}</strong>
          <small>In selected date range</small>
        </article>
        <article className="surface report-summary-card">
          <span>Stopped / abandoned</span>
          <strong>{isLoading ? '—' : stoppedCount}</strong>
          <small>Stored with database status</small>
        </article>
      </section>

      <div className="section-title report-history-heading">
        <h2><Timer size={16} aria-hidden="true" /> Session-Level Focus Reports</h2>
        <label>
          <span className="sr-only">Session date range</span>
          <select value={rangeDays} onChange={(event) => setRangeDays(Number(event.currentTarget.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={0}>All time</option>
          </select>
        </label>
      </div>

      {isLoading ? (
        <div className="surface recent-loading"><span className="spinner" /><span>Loading your focus history…</span></div>
      ) : filteredSessions.length ? (
        <div className="surface report-session-cards">
          {filteredSessions.map((session) => {
            const summary = resolveSessionReportMetrics(session, localReportsMap)
            return (
              <article className="report-session-detail-card" key={session.id}>
                <div className="report-session-detail-top">
                  <div>
                    <span className={`report-outcome report-outcome-${session.status}`}>
                      {getOutcomeLabel(session.status)}
                    </span>
                    <strong className="report-session-time">
                      <time dateTime={session.started_at}>
                        {new Date(session.started_at).toLocaleString()}
                      </time>
                    </strong>
                    <span className="report-session-id">
                      Session ID: <code>{session.id}</code>
                    </span>
                  </div>
                  {summary ? (
                    <div className="report-session-score-box">
                      {summary.isInsufficientData || summary.starRating === null ? (
                        <span className="star-rating-badge star-rating-badge--warn">
                          Insufficient monitoring data
                        </span>
                      ) : (
                        <>
                          <span
                            className="star-rating-badge"
                            aria-label={`${summary.starRating} out of 5 stars`}
                          >
                            {'★'.repeat(summary.starRating)}{'☆'.repeat(5 - summary.starRating)} ({summary.starRating}★)
                          </span>
                          <strong className="report-focus-pct">
                            {summary.focusPercentage !== null ? `${summary.focusPercentage.toFixed(1)}% Focus` : 'Unrated'}
                          </strong>
                        </>
                      )}
                      <button
                        type="button"
                        className="button-secondary button-sm"
                        onClick={() => openSessionSummary(summary)}
                      >
                        Full Breakdown
                      </button>
                    </div>
                  ) : (
                    <strong>In progress (not finalized)</strong>
                  )}
                </div>

                {summary && (
                  <div className="report-session-metrics-grid">
                    <div>
                      <small>Total Duration</small>
                      <strong>{formatDurationSeconds(summary.effectiveDurationSeconds)}</strong>
                    </div>
                    <div>
                      <small>Focused Time (Green)</small>
                      <strong>{formatDurationSeconds(summary.focusedSeconds)}</strong>
                    </div>
                    <div>
                      <small>Looking Away (Yellow)</small>
                      <strong>{formatDurationSeconds(summary.distractedSeconds)}</strong>
                    </div>
                    <div>
                      <small>Face Not Detected (Red)</small>
                      <strong>{formatDurationSeconds(summary.notDetectedSeconds)}</strong>
                    </div>
                    <div>
                      <small>Camera Unmonitored</small>
                      <strong>{formatDurationSeconds(summary.unavailableSeconds)}</strong>
                    </div>
                    <div>
                      <small>Identity Alerts</small>
                      <strong>{summary.identityAlertCount}</strong>
                    </div>
                    <div>
                      <small>Blocked Attempts</small>
                      <strong>{summary.blockedAttemptCount}</strong>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState
          icon={BarChart3}
          title="No sessions in this date range"
          description="Choose a wider range or complete a focus session to create report data."
        />
      )}

      <section className="surface report-chart-card" aria-labelledby="daily-focus-title">
        <div className="report-section-heading">
          <div>
            <p className="eyebrow">Daily activity</p>
            <h2 id="daily-focus-title">Focus time · last 7 days</h2>
          </div>
          <span>Total in selected range: {isLoading ? '—' : formatReportDuration(totalSeconds)}</span>
        </div>
        {isLoading ? (
          <div className="loading-inline"><span className="spinner" /><span>Loading session history…</span></div>
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No session history yet"
            description="Saved focus sessions will appear here. No sample data is generated."
          />
        ) : (
          <div className="report-chart" role="img" aria-label="Recorded focus duration for each of the last seven days">
            {dailyTotals.map((day) => {
              const height = maxDailySeconds === 0
                ? 0
                : Math.max(4, Math.round(day.seconds / maxDailySeconds * 100))
              return (
                <div className="report-chart-column" key={day.date} aria-label={`${getDateLabel(day.date)}: ${formatReportDuration(day.seconds)}`}>
                  <strong>{day.seconds ? formatReportDuration(day.seconds) : '—'}</strong>
                  <div className="report-chart-track">
                    <span style={{ height: `${height}%` }} />
                  </div>
                  <small>{getDateLabel(day.date)}</small>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="surface report-local-card" aria-labelledby="monitoring-report-title">
        <div className="report-section-heading">
          <div>
            <p className="eyebrow">Cumulative browser-local diagnostics (separate from session scores)</p>
            <h2 id="monitoring-report-title"><Camera size={16} aria-hidden="true" /> Cumulative Webcam Monitoring</h2>
          </div>
          <span>Not uploaded</span>
        </div>
        {monitoringStatsUnavailable ? (
          <StatusMessage kind="error">{monitoringStatsUnavailable}</StatusMessage>
        ) : hasMonitoringStats && monitoringStats ? (
          <div className="report-local-stats">
            <div><strong>{formatReportDuration(monitoringStats.focusedSeconds)}</strong><span>Face facing screen</span></div>
            <div><strong>{formatReportDuration(monitoringStats.distractedSeconds)}</strong><span>Looking away</span></div>
            <div><strong>{formatReportDuration(monitoringStats.faceMissingSeconds)}</strong><span>Face not detected</span></div>
          </div>
        ) : (
          <p className="report-no-data">No classified webcam-monitoring duration has been recorded in this browser.</p>
        )}
      </section>

      <section className="surface report-local-card" aria-labelledby="blocked-report-title">
        <div className="report-section-heading">
          <div>
            <p className="eyebrow">Chrome extension log</p>
            <h2 id="blocked-report-title"><ShieldCheck size={16} aria-hidden="true" /> Recent Blocked Website Attempts</h2>
          </div>
          <span>{blockedCount === null ? 'Not available' : `${blockedCount} recorded locally`}</span>
        </div>
        {blockedEventsUnavailable ? (
          <p className="report-no-data">{blockedEventsUnavailable}</p>
        ) : blockedEvents.length ? (
          <ul className="report-event-list">
            {blockedEvents.slice(0, 10).map((event, index) => (
              <li key={`${event.timestamp}-${event.domain}-${index}`}>
                <strong>{event.domain}</strong>
                <time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleString()}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="report-no-data">The extension has not recorded a blocked attempt on this browser.</p>
        )}
      </section>
    </div>
  )
}
