import { useFocusSession } from '../focus/FocusSessionContext'
import { formatDurationSeconds } from '../reports/reporting'

function renderStars(starRating: number | null): string {
  if (starRating === null) return '☆☆☆☆☆'
  const filled = Math.max(1, Math.min(5, Math.round(starRating)))
  return '★'.repeat(filled) + '☆'.repeat(5 - filled)
}

function getTierLabel(starRating: number | null, isInsufficientData: boolean): string {
  if (isInsufficientData || starRating === null) {
    return 'Insufficient camera monitoring to calculate focus score'
  }
  switch (starRating) {
    case 5:
      return '5 Stars — Elite Deep Focus (90–100%)'
    case 4:
      return '4 Stars — Strong Focus (80–89%)'
    case 3:
      return '3 Stars — Moderate Focus (65–79%)'
    case 2:
      return '2 Stars — Frequent Distractions (50–64%)'
    default:
      return '1 Star — Needs Focus Recovery (< 50%)'
  }
}

export function SessionCompletionModal() {
  const { completedSessionSummary, dismissCompletedSessionSummary } = useFocusSession()

  if (!completedSessionSummary) return null

  const {
    sessionId,
    status,
    effectiveDurationSeconds,
    focusedSeconds,
    distractedSeconds,
    notDetectedSeconds,
    unavailableSeconds,
    identityAlertCount,
    blockedAttemptCount,
    focusPercentage,
    starRating,
    isInsufficientData,
    feedback,
    formulaSummary,
    completedAt,
  } = completedSessionSummary

  const isCompleted = status === 'completed'

  return (
    <div
      className="strict-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-completion-title"
    >
      <div className="strict-modal-card completion-modal-card">
        <div className="strict-modal-header">
          <div>
            <p className="eyebrow">
              {isCompleted ? 'Focus Session Complete' : 'Focus Session Ended Early'}
            </p>
            <h2 id="session-completion-title">
              {isCompleted
                ? 'Congratulations! Focus session completed.'
                : 'Focus Session Summary & Score'}
            </h2>
            <p className="subtitle">
              Session ID: <code>{sessionId}</code> · Recorded{' '}
              {new Date(completedAt).toLocaleString()}
            </p>
          </div>
          <span
            className={`status-pill ${
              isInsufficientData
                ? 'status-pill--warn'
                : starRating && starRating >= 4
                  ? 'status-pill--ok'
                  : starRating === 3
                    ? ''
                    : 'status-pill--warn'
            }`}
          >
            {isInsufficientData ? 'Insufficient Monitoring Data' : isCompleted ? 'Completed' : 'Stopped'}
          </span>
        </div>

        <div className="completion-reward-banner">
          <div className="completion-stars" aria-label={starRating ? `${starRating} out of 5 stars` : 'Unrated'}>
            {isInsufficientData ? (
              <span className="insufficient-badge">Insufficient Monitoring Data</span>
            ) : (
              renderStars(starRating)
            )}
          </div>
          <div className="completion-score-main">
            <span className="completion-percentage">
              {isInsufficientData || focusPercentage === null
                ? 'No verified data'
                : `${focusPercentage.toFixed(1)}%`}
            </span>
            <span className="completion-tier-label">{getTierLabel(starRating, isInsufficientData)}</span>
          </div>
        </div>

        <div className="completion-metrics-grid">
          <div className="stat-box">
            <span className="stat-label">Total Session Duration</span>
            <strong className="stat-value">
              {formatDurationSeconds(effectiveDurationSeconds)}
            </strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">Screen-Facing Focused Time (GREEN)</span>
            <strong className="stat-value">
              {formatDurationSeconds(focusedSeconds)}
            </strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">Looking-Away Time (YELLOW)</span>
            <strong className="stat-value">
              {formatDurationSeconds(distractedSeconds)}
            </strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">No-Face Time (RED)</span>
            <strong className="stat-value">
              {formatDurationSeconds(notDetectedSeconds)}
            </strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">Camera-Unmonitored Time</span>
            <strong className="stat-value">
              {formatDurationSeconds(unavailableSeconds)}
            </strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">Blocked Website Attempts</span>
            <strong className="stat-value">{blockedAttemptCount}</strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">Unknown-Person / Identity Alerts</span>
            <strong className="stat-value">{identityAlertCount}</strong>
          </div>
          <div className="stat-box">
            <span className="stat-label">Earned Star Rating</span>
            <strong className="stat-value">
              {isInsufficientData || starRating === null ? 'Unrated' : `${starRating} / 5 ★`}
            </strong>
          </div>
        </div>

        <div className="strict-section-box">
          <h3>Actionable Focus Recommendation</h3>
          <ul className="strict-Modal-list">
            {feedback.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="strict-section-box completion-formula-box">
          <h3>Transparent Scoring Formula & Star Tiers</h3>
          <p className="field-hint">{formulaSummary}</p>
          <div className="star-rubric-row">
            <span className="tag-chip">90–100%: 5 ★</span>
            <span className="tag-chip">80–89%: 4 ★</span>
            <span className="tag-chip">65–79%: 3 ★</span>
            <span className="tag-chip">50–64%: 2 ★</span>
            <span className="tag-chip">Below 50%: 1 ★</span>
            <span className="tag-chip tag-chip--blocked">Unmonitored camera: Insufficient data</span>
          </div>
        </div>

        <div className="strict-modal-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={dismissCompletedSessionSummary}
          >
            Done & Return to Workspace
          </button>
        </div>
      </div>
    </div>
  )
}
