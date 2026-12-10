import { ArrowRight, Clock3, Star, Timer } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { FocusTimerPanel } from '../components/FocusTimerPanel'
import { FocusMonitor } from '../components/FocusMonitor'
import { EmptyState } from '../components/EmptyState'
import { PageHeading } from '../components/PageHeading'
import { StatusMessage } from '../components/StatusMessage'
import { useFocusSession } from '../focus/FocusSessionContext'
import type { FocusSession } from '../focus/focusTimer'

function getSessionLabel(session: FocusSession) {
  if (session.status === 'in_progress') return 'In progress'
  if (session.status === 'completed') return 'Completed'
  return 'Stopped'
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return `${Math.max(0, Math.floor(seconds))} sec`
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes ? `${hours} hr ${remainingMinutes} min` : `${hours} hr`
}

export function DashboardPage() {
  const { user } = useAuth()
  const {
    sessions,
    completedSessionCount,
    historyError,
    isLoading,
    getSessionSummaryForSession,
    openSessionSummary,
  } = useFocusSession()
  const name =
    user?.user_metadata.display_name ||
    user?.user_metadata.full_name ||
    user?.user_metadata.name ||
    user?.email?.split('@')[0] ||
    'there'
  const latestCompletedSession = sessions.find((session) => session.status === 'completed')
  const latestSummary = latestCompletedSession
    ? getSessionSummaryForSession(latestCompletedSession)
    : null

  return (
    <div className="dashboard-page-container">
      <PageHeading
        eyebrow="Your workspace"
        title="Dashboard"
        description="A unified Strict Focus Mode workspace with automatic camera monitoring and default-deny website blocking."
      />

      <FocusTimerPanel />
      <FocusMonitor />

      <section className="dashboard-stats" aria-label="Focus session summary">
        <article className="surface dashboard-stat">
          <span className="dashboard-stat-icon"><Timer size={17} /></span>
          <span><small>Completed sessions</small><strong>{isLoading ? '—' : completedSessionCount}</strong></span>
        </article>
        <article className="surface dashboard-stat">
          <span className="dashboard-stat-icon"><Clock3 size={17} /></span>
          <span><small>Latest completed focus time</small><strong>
            {isLoading || !latestCompletedSession ? '—' : formatDuration(latestCompletedSession.duration_seconds)}
          </strong></span>
        </article>
        <article className="surface dashboard-stat">
          <span className="dashboard-stat-icon"><Star size={17} /></span>
          <span>
            <small>Latest session score</small>
            <strong>
              {isLoading || !latestSummary
                ? '—'
                : latestSummary.isInsufficientData || latestSummary.starRating === null
                  ? 'Insufficient data'
                  : `${latestSummary.starRating} ★ (${latestSummary.focusPercentage?.toFixed(0)}%)`}
            </strong>
          </span>
        </article>
        <div className="dashboard-greeting">
          <span>Welcome back, <strong>{name}</strong></span>
          <span>Your sessions are private to your account.</span>
        </div>
      </section>

      <div className="section-title">
        <h2>Recent focus sessions</h2>
        <Link className="inline-link recent-link" to="/reports">Full session reports <ArrowRight size={14} /></Link>
      </div>

      {isLoading ? (
        <div className="surface recent-loading" aria-live="polite">
          <span className="spinner" />
          <span>Loading your focus history…</span>
        </div>
      ) : historyError ? (
        <StatusMessage kind="error">{historyError}</StatusMessage>
      ) : sessions.length > 0 ? (
        <div className="surface recent-sessions">
          {sessions.slice(0, 5).map((session) => {
            const summary = getSessionSummaryForSession(session)
            return (
              <article className="recent-session-row" key={session.id}>
                <span className={`session-status-indicator session-status-${session.status}`} />
                <div className="recent-session-main">
                  <strong>
                    {getSessionLabel(session)}{' '}
                    <code className="session-id-badge">#{session.id.slice(0, 8)}</code>
                  </strong>
                  <span>{new Date(session.started_at).toLocaleString()}</span>
                </div>
                {summary && (
                  summary.isInsufficientData || summary.starRating === null ? (
                    <span className="star-rating-badge star-rating-badge--warn">
                      Insufficient data
                    </span>
                  ) : (
                    <span className="star-rating-badge" title={`Focus score: ${summary.focusPercentage?.toFixed(1)}%`}>
                      {'★'.repeat(summary.starRating)}{'☆'.repeat(5 - summary.starRating)} · {summary.focusPercentage?.toFixed(0)}%
                    </span>
                  )
                )}
                <span className="recent-session-duration">
                  {formatDuration(session.duration_seconds)}
                </span>
                {summary && (
                  <button
                    type="button"
                    className="button-secondary button-sm"
                    onClick={() => openSessionSummary(summary)}
                  >
                    View score
                  </button>
                )}
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState
          icon={Timer}
          title="No sessions yet"
          description="Your saved focus sessions will appear here after you complete or stop one."
          action={<Link className="inline-link" to="/focus">Explore focus session <ArrowRight size={14} /></Link>}
        />
      )}
    </div>
  )
}
