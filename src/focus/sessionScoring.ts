export interface SessionTelemetry {
  focusedSeconds: number
  distractedSeconds: number
  notDetectedSeconds: number
  unavailableSeconds: number
  identityAlertCount: number
  blockedAttemptCount: number
  baselineBlockedCount: number
}

export type StarRating = 1 | 2 | 3 | 4 | 5

export interface SessionScoreSummary {
  sessionId: string
  status: 'completed' | 'abandoned'
  durationSeconds: number
  effectiveDurationSeconds: number
  focusedSeconds: number
  distractedSeconds: number
  notDetectedSeconds: number
  unavailableSeconds: number
  identityAlertCount: number
  blockedAttemptCount: number
  focusPercentage: number | null
  starRating: StarRating | null
  isInsufficientData: boolean
  feedback: string[]
  formulaSummary: string
  completedAt: string
}

export const SCORING_FORMULA_DESCRIPTION =
  'Focus % = (Screen-Facing Focused Time ÷ Total Session Duration × 100) − (2% × Blocked Website Attempts, max 30%) − (3% × Unfamiliar-Person Alerts, max 15%). Unmonitored or unavailable camera time counts toward total duration, never as focused time. Sessions without verified camera monitoring show "Insufficient monitoring data" rather than a 1-star score.'

function clampNonNegativeInt(value: unknown): number {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.floor(num)
}

export function getStarRatingForPercentage(focusPercentage: number): StarRating {
  if (!Number.isFinite(focusPercentage) || focusPercentage < 50) return 1
  if (focusPercentage >= 90) return 5
  if (focusPercentage >= 80) return 4
  if (focusPercentage >= 65) return 3
  return 2
}

export function buildActionableFeedback(params: {
  effectiveDurationSeconds: number
  focusedSeconds: number
  distractedSeconds: number
  notDetectedSeconds: number
  unavailableSeconds: number
  identityAlertCount: number
  blockedAttemptCount: number
  focusPercentage: number | null
  starRating: StarRating | null
  isInsufficientData: boolean
}): string[] {
  const {
    effectiveDurationSeconds,
    focusedSeconds,
    distractedSeconds,
    notDetectedSeconds,
    unavailableSeconds,
    identityAlertCount,
    blockedAttemptCount,
    starRating,
    isInsufficientData,
  } = params

  const feedback: string[] = []

  if (effectiveDurationSeconds === 0) {
    feedback.push('This session ended immediately before any focus time was accumulated.')
    return feedback
  }

  if (isInsufficientData) {
    feedback.push(
      'Camera monitoring was inactive or unavailable during this session. To verify screen-facing focus and calculate an accurate star rating, grant camera permission before starting your session.',
    )
    if (blockedAttemptCount > 0) {
      feedback.push(
        `Chrome intercepted ${blockedAttemptCount} unapproved website navigation attempt${blockedAttemptCount === 1 ? '' : 's'}. Close distracting tabs before starting focus.`,
      )
    }
    return feedback
  }

  if (unavailableSeconds > 0 && unavailableSeconds >= effectiveDurationSeconds * 0.2) {
    feedback.push(
      'Camera monitoring was inactive or interrupted for part of this session. Keep camera permission enabled throughout the session so all focused time can be credited.',
    )
  }

  if (distractedSeconds > 0 && distractedSeconds >= effectiveDurationSeconds * 0.15) {
    feedback.push(
      'Sustained looking-away intervals reduced your score. Keep your primary IDE or documentation centered in your camera line of sight.',
    )
  }

  if (notDetectedSeconds > 0 && notDetectedSeconds >= effectiveDurationSeconds * 0.1) {
    feedback.push(
      'Your face was out of frame for part of the session. Adjust room lighting or pause the session timer before stepping away from your desk.',
    )
  }

  if (blockedAttemptCount > 0) {
    feedback.push(
      `Chrome intercepted ${blockedAttemptCount} unapproved website navigation attempt${blockedAttemptCount === 1 ? '' : 's'} (−${Math.min(30, blockedAttemptCount * 2)}% score penalty). Close distracting tabs before starting focus.`,
    )
  }

  if (identityAlertCount > 0) {
    feedback.push(
      `${identityAlertCount} unfamiliar-face warning${identityAlertCount === 1 ? ' was' : 's were'} recorded locally (−${Math.min(15, identityAlertCount * 3)}% penalty). Re-enroll your local face template if lighting or eyewear changed.`,
    )
  }

  if (starRating === 5 && feedback.length === 0) {
    feedback.push(
      `Outstanding consistency! You maintained strong screen-facing focus (${focusedSeconds}s verified) and avoided distracting websites throughout the session.`,
    )
  } else if (starRating && starRating >= 4 && feedback.length === 0) {
    feedback.push(
      'Solid focus session! Minimizing brief looking-away moments will push your next session into the 5-star tier (90%+).',
    )
  } else if (feedback.length === 0) {
    feedback.push(
      'Stay facing your workspace and avoid blocked site detours to reach 80%+ (4 stars) or 90%+ (5 stars) on your next session.',
    )
  }

  return feedback
}

export function calculateSessionScore(params: {
  sessionId: string
  status: 'completed' | 'abandoned'
  durationSeconds: number
  telemetry: Partial<SessionTelemetry>
  completedAt?: string
}): SessionScoreSummary {
  const durationSeconds = clampNonNegativeInt(params.durationSeconds)
  const focusedSeconds = clampNonNegativeInt(params.telemetry.focusedSeconds)
  const distractedSeconds = clampNonNegativeInt(params.telemetry.distractedSeconds)
  const notDetectedSeconds = clampNonNegativeInt(params.telemetry.notDetectedSeconds)
  const rawUnavailableSeconds = clampNonNegativeInt(params.telemetry.unavailableSeconds)
  const identityAlertCount = clampNonNegativeInt(params.telemetry.identityAlertCount)
  const blockedAttemptCount = clampNonNegativeInt(params.telemetry.blockedAttemptCount)

  const classifiedCameraSeconds = focusedSeconds + distractedSeconds + notDetectedSeconds
  const unattributedSeconds = Math.max(0, durationSeconds - (classifiedCameraSeconds + rawUnavailableSeconds))
  const unavailableSeconds = rawUnavailableSeconds + unattributedSeconds
  const effectiveDurationSeconds = Math.max(
    durationSeconds,
    classifiedCameraSeconds + unavailableSeconds,
  )

  // Insufficient data condition: session ran with zero verified camera monitoring,
  // or camera was unmonitored for over 80% of session and zero focused seconds were recorded.
  const isInsufficientData = effectiveDurationSeconds > 0
    && (classifiedCameraSeconds === 0 || (focusedSeconds === 0 && unavailableSeconds >= effectiveDurationSeconds * 0.8))

  let focusPercentage: number | null = null
  let starRating: StarRating | null = null

  if (!isInsufficientData && effectiveDurationSeconds > 0) {
    const basePercentage = (Math.min(focusedSeconds, effectiveDurationSeconds) / effectiveDurationSeconds) * 100
    const blockedPenalty = Math.min(30, blockedAttemptCount * 2)
    const identityPenalty = Math.min(15, identityAlertCount * 3)
    const rawScore = Math.max(0, Math.min(100, basePercentage - blockedPenalty - identityPenalty))
    focusPercentage = Math.round(rawScore * 100) / 100
    starRating = getStarRatingForPercentage(focusPercentage)
  }

  const feedback = buildActionableFeedback({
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
  })

  return {
    sessionId: params.sessionId,
    status: params.status,
    durationSeconds,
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
    formulaSummary: SCORING_FORMULA_DESCRIPTION,
    completedAt: params.completedAt ?? new Date().toISOString(),
  }
}

function activeTelemetryStorageKey(userId: string, sessionId: string): string {
  return `ai-coder-analyzer:session-telemetry:v1:${userId}:${sessionId}`
}

function sessionReportsStorageKey(userId: string): string {
  return `ai-coder-analyzer:session-reports:v1:${userId}`
}

export function createEmptySessionTelemetry(baselineBlockedCount = 0): SessionTelemetry {
  return {
    focusedSeconds: 0,
    distractedSeconds: 0,
    notDetectedSeconds: 0,
    unavailableSeconds: 0,
    identityAlertCount: 0,
    blockedAttemptCount: 0,
    baselineBlockedCount: clampNonNegativeInt(baselineBlockedCount),
  }
}

export function readActiveSessionTelemetry(
  userId: string,
  sessionId: string,
): SessionTelemetry | null {
  try {
    const raw = localStorage.getItem(activeTelemetryStorageKey(userId, sessionId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    return {
      focusedSeconds: clampNonNegativeInt(parsed.focusedSeconds),
      distractedSeconds: clampNonNegativeInt(parsed.distractedSeconds),
      notDetectedSeconds: clampNonNegativeInt(parsed.notDetectedSeconds),
      unavailableSeconds: clampNonNegativeInt(parsed.unavailableSeconds),
      identityAlertCount: clampNonNegativeInt(parsed.identityAlertCount),
      blockedAttemptCount: clampNonNegativeInt(parsed.blockedAttemptCount),
      baselineBlockedCount: clampNonNegativeInt(parsed.baselineBlockedCount),
    }
  } catch {
    return null
  }
}

export function persistActiveSessionTelemetry(
  userId: string,
  sessionId: string,
  telemetry: SessionTelemetry,
): void {
  try {
    localStorage.setItem(
      activeTelemetryStorageKey(userId, sessionId),
      JSON.stringify(telemetry),
    )
  } catch {
    // Best-effort local persistence during active session ticks
  }
}

export function clearActiveSessionTelemetry(userId: string, sessionId: string): void {
  try {
    localStorage.removeItem(activeTelemetryStorageKey(userId, sessionId))
  } catch {
    // Ignore storage removal errors
  }
}

export function readSessionReportsMap(userId: string): Record<string, SessionScoreSummary> {
  try {
    const raw = localStorage.getItem(sessionReportsStorageKey(userId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, SessionScoreSummary>
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed
  } catch {
    return {}
  }
}

export function saveSessionReportRecord(
  userId: string,
  summary: SessionScoreSummary,
): { saved: SessionScoreSummary; alreadyRewarded: boolean } {
  const existingMap = readSessionReportsMap(userId)
  const existing = existingMap[summary.sessionId]
  if (existing) {
    return { saved: existing, alreadyRewarded: true }
  }
  const nextMap: Record<string, SessionScoreSummary> = {
    ...existingMap,
    [summary.sessionId]: summary,
  }
  try {
    localStorage.setItem(sessionReportsStorageKey(userId), JSON.stringify(nextMap))
  } catch {
    // Ignore local storage quota errors
  }
  return { saved: summary, alreadyRewarded: false }
}
