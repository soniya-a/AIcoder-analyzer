export type FocusMode = 'focus' | 'short_break' | 'long_break'
export type TimerPhase = 'running' | 'paused'

export interface FocusSettings {
  focus_duration_minutes: number
  short_break_minutes: number
  long_break_minutes: number
}

export interface FocusSession {
  id: string
  user_id: string
  started_at: string
  ended_at: string | null
  status: 'in_progress' | 'completed' | 'abandoned'
  duration_seconds: number
  focused_seconds?: number
  distracted_seconds?: number
  not_detected_seconds?: number
  unavailable_seconds?: number
  identity_alert_count?: number
  blocked_attempt_count?: number
  focus_percentage?: number | null
  star_rating?: number | null
  reward_claimed_at?: string | null
}

export interface TimerState {
  mode: FocusMode
  phase: TimerPhase
  durationMs: number
  remainingMs: number
  deadlineAt: number | null
  sessionId: string | null
  startedAt: string | null
}

export interface StoredTimerState extends TimerState {
  userId: string
  version: 1
}

export const DEFAULT_FOCUS_SETTINGS: FocusSettings = {
  focus_duration_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
}

export function getRemainingMs(timer: TimerState, now: number): number {
  if (timer.phase === 'paused' || timer.deadlineAt === null) {
    return Math.max(0, timer.remainingMs)
  }
  return Math.max(0, timer.deadlineAt - now)
}

export function getDurationMs(settings: FocusSettings, mode: FocusMode): number {
  const minutes = mode === 'focus'
    ? settings.focus_duration_minutes
    : mode === 'short_break'
      ? settings.short_break_minutes
      : settings.long_break_minutes
  return minutes * 60_000
}

export function createRunningTimer(
  mode: FocusMode,
  durationMs: number,
  now: number,
  sessionId: string | null = null,
  startedAt: string | null = null,
  remainingMs = durationMs,
): TimerState {
  return {
    mode,
    phase: 'running',
    durationMs,
    remainingMs,
    deadlineAt: now + remainingMs,
    sessionId,
    startedAt,
  }
}

export function pauseTimer(timer: TimerState, now: number): TimerState {
  return {
    ...timer,
    phase: 'paused',
    remainingMs: getRemainingMs(timer, now),
    deadlineAt: null,
  }
}

export function resumeTimer(timer: TimerState, now: number): TimerState {
  return {
    ...timer,
    phase: 'running',
    deadlineAt: now + timer.remainingMs,
  }
}

export function getElapsedSeconds(timer: TimerState, now: number): number {
  return Math.max(0, Math.floor((timer.durationMs - getRemainingMs(timer, now)) / 1000))
}

export function createFinishedSessionPatch(
  status: Extract<FocusSession['status'], 'completed' | 'abandoned'>,
  timer: TimerState,
  now: number,
) {
  return {
    status,
    ended_at: new Date(now).toISOString(),
    duration_seconds: getElapsedSeconds(timer, now),
  }
}

export function formatRemainingTime(milliseconds: number): string {
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function isStoredTimerState(value: unknown, userId: string): value is StoredTimerState {
  if (!value || typeof value !== 'object') return false
  const state = value as Partial<StoredTimerState>
  return state.version === 1
    && state.userId === userId
    && (state.mode === 'focus' || state.mode === 'short_break' || state.mode === 'long_break')
    && (state.phase === 'running' || state.phase === 'paused')
    && typeof state.durationMs === 'number'
    && Number.isFinite(state.durationMs)
    && state.durationMs > 0
    && state.durationMs <= 180 * 60_000
    && typeof state.remainingMs === 'number'
    && Number.isFinite(state.remainingMs)
    && state.remainingMs >= 0
    && state.remainingMs <= state.durationMs
    && (state.phase === 'running'
      ? typeof state.deadlineAt === 'number' && Number.isFinite(state.deadlineAt)
      : state.deadlineAt === null)
    && (state.mode === 'focus'
      ? typeof state.sessionId === 'string'
        && typeof state.startedAt === 'string'
        && Number.isFinite(Date.parse(state.startedAt))
      : state.sessionId === null && state.startedAt === null)
}

export function makeStoredTimerState(
  timer: TimerState,
  userId: string,
): StoredTimerState {
  return { ...timer, userId, version: 1 }
}
