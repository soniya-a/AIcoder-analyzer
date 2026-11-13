import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { supabase } from '../lib/supabase'
import { getErrorMessage } from '../lib/errorMessage'
import {
  EXTENSION_STATUS_EVENT,
  EXTENSION_SYNC_REQUEST_EVENT,
  getBlockedAttemptMetrics,
  getExtensionStatus,
  syncExtensionPolicy,
  type ExtensionStatus,
} from '../filters/codingModeExtension'
import {
  DEFAULT_BLOCKED_APPLICATIONS,
  completeFocusSessionInEnforcer,
  getWindowsEnforcerStatus,
  lockFocusSessionInEnforcer,
  recordFocusMonitoringEvidence,
  type EnforcerServiceStatus,
} from '../enforcer/windowsEnforcerClient'
import { getEnabledDistractionSites, type DistractionBlockerSettings } from '../filters/distractionBlocker'
import type { PermittedWebsite } from '../filters/codingMode'
import {
  createDefaultStrictFocusPreferences,
  isMissingSchemaError,
  loadStrictFocusPreferences,
  saveStrictFocusOnboardingAndPreferences,
  type StrictFocusUserPreferences,
} from '../filters/strictFocusPreferences'
import {
  FocusSessionContext,
  type CameraMonitorSnapshot,
} from './FocusSessionContext'
import {
  DEFAULT_FOCUS_SETTINGS,
  createFinishedSessionPatch,
  createRunningTimer,
  getDurationMs,
  getRemainingMs,
  isStoredTimerState,
  makeStoredTimerState,
  pauseTimer,
  resumeTimer,
  type FocusMode,
  type FocusSession,
  type FocusSettings,
  type TimerState,
} from './focusTimer'
import {
  calculateSessionScore,
  clearActiveSessionTelemetry,
  createEmptySessionTelemetry,
  persistActiveSessionTelemetry,
  readActiveSessionTelemetry,
  readSessionReportsMap,
  saveSessionReportRecord,
  type SessionScoreSummary,
  type SessionTelemetry,
} from './sessionScoring'

interface FocusSessionProviderProps {
  userId: string
  children: ReactNode
}

const BASE_SESSION_SELECT = 'id, user_id, started_at, ended_at, status, duration_seconds'
const FULL_SESSION_SELECT =
  'id, user_id, started_at, ended_at, status, duration_seconds, focused_seconds, distracted_seconds, not_detected_seconds, unavailable_seconds, identity_alert_count, blocked_attempt_count, focus_percentage, star_rating, reward_claimed_at'

function storageKey(userId: string) {
  return `ai-coder-analyzer:focus-timer:${userId}`
}

function readStoredTimer(userId: string): ReturnType<typeof makeStoredTimerState> | null {
  const raw = localStorage.getItem(storageKey(userId))
  if (!raw) return null
  const value: unknown = JSON.parse(raw)
  if (isStoredTimerState(value, userId)) return value
  localStorage.removeItem(storageKey(userId))
  return null
}

function persistTimer(userId: string, timer: TimerState | null) {
  const key = storageKey(userId)
  if (timer) {
    localStorage.setItem(key, JSON.stringify(makeStoredTimerState(timer, userId)))
  } else {
    localStorage.removeItem(key)
  }
}

function mergeSessionWithLocalReport(
  session: FocusSession,
  reportsMap: Record<string, SessionScoreSummary>,
): FocusSession {
  const report = reportsMap[session.id]
  if (!report) return session
  return {
    ...session,
    focused_seconds: session.focused_seconds ?? report.focusedSeconds,
    distracted_seconds: session.distracted_seconds ?? report.distractedSeconds,
    not_detected_seconds: session.not_detected_seconds ?? report.notDetectedSeconds,
    unavailable_seconds: session.unavailable_seconds ?? report.unavailableSeconds,
    identity_alert_count: session.identity_alert_count ?? report.identityAlertCount,
    blocked_attempt_count: session.blocked_attempt_count ?? report.blockedAttemptCount,
    focus_percentage: session.focus_percentage ?? report.focusPercentage,
    star_rating: session.star_rating ?? report.starRating,
    reward_claimed_at: session.reward_claimed_at ?? report.completedAt,
  }
}

const INITIAL_CAMERA_SNAPSHOT: CameraMonitorSnapshot = {
  isMonitoring: false,
  isStarting: false,
  attentionStatus: 'checking',
  identityStatus: 'unavailable',
  permissionState: 'prompt',
  error: '',
}

export function FocusSessionProvider({ userId, children }: FocusSessionProviderProps) {
  const [settings, setSettings] = useState<FocusSettings>(DEFAULT_FOCUS_SETTINGS)
  const [sessions, setSessions] = useState<FocusSession[]>([])
  const [completedSessionCount, setCompletedSessionCount] = useState(0)
  const [timer, setTimer] = useState<TimerState | null>(null)
  const [interruptedSession, setInterruptedSession] = useState<FocusSession | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isStarting, setIsStarting] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [extensionSyncError, setExtensionSyncError] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(0)

  const [strictPrefs, setStrictPrefs] = useState<StrictFocusUserPreferences>(
    createDefaultStrictFocusPreferences,
  )
  const [showOnboardingModal, setShowOnboardingModal] = useState(false)
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus | null>(null)
  const [enforcerStatus, setEnforcerStatus] = useState<EnforcerServiceStatus | null>(null)
  const [cameraSnapshot, setCameraSnapshot] = useState<CameraMonitorSnapshot>(INITIAL_CAMERA_SNAPSHOT)
  const cameraSnapshotRef = useRef<CameraMonitorSnapshot>(INITIAL_CAMERA_SNAPSHOT)
  const lastMonitoringEventTypeRef = useRef<string | null>(null)
  const activePolicyHashRef = useRef<string>('sha256:browser-default')
  const activeEnforcementLayersRef = useRef<string[]>(['chrome_extension_dnr'])
  const [activeTelemetry, setActiveTelemetry] = useState<SessionTelemetry>(() => (
    createEmptySessionTelemetry(0)
  ))
  const activeTelemetryRef = useRef<SessionTelemetry>(createEmptySessionTelemetry(0))
  const [completedSessionSummary, setCompletedSessionSummary] = useState<SessionScoreSummary | null>(null)
  const lastIdentityAlertAtRef = useRef<number>(0)

  const startingRef = useRef(false)
  const finishingRef = useRef(false)
  const autoCompletedSessionRef = useRef<string | null>(null)

  const updateCameraSnapshot = useCallback((patch: Partial<CameraMonitorSnapshot>) => {
    setCameraSnapshot((current) => {
      const next = { ...current, ...patch }
      cameraSnapshotRef.current = next
      return next
    })
  }, [])

  const recordIdentityAlertEpisode = useCallback(() => {
    if (!timer || timer.mode !== 'focus' || timer.phase !== 'running' || !timer.sessionId) {
      return
    }
    const currentTime = Date.now()
    if (currentTime - lastIdentityAlertAtRef.current < 15000) {
      return
    }
    lastIdentityAlertAtRef.current = currentTime
    const nextTelemetry: SessionTelemetry = {
      ...activeTelemetryRef.current,
      identityAlertCount: activeTelemetryRef.current.identityAlertCount + 1,
    }
    activeTelemetryRef.current = nextTelemetry
    setActiveTelemetry(nextTelemetry)
    persistActiveSessionTelemetry(userId, timer.sessionId, nextTelemetry)
  }, [timer, userId])

  const refreshStrictPrefs = useCallback(async () => {
    const loadedPrefs = await loadStrictFocusPreferences(userId)
    setStrictPrefs(loadedPrefs)
  }, [userId])

  useEffect(() => {
    let active = true

    async function loadWorkspace() {
      if (!supabase) {
        setError('Supabase is not configured. Focus sessions require a Supabase connection.')
        setIsLoading(false)
        return
      }

      let storedTimer: ReturnType<typeof makeStoredTimerState> | null = null
      let storageError = ''
      try {
        storedTimer = readStoredTimer(userId)
      } catch {
        storageError = 'The saved timer could not be read from this browser. Any active session will be available for recovery.'
      }

      const fetchSessions = async (selectClause: string) => (
        supabase!
          .from('focus_sessions')
          .select(selectClause)
          .eq('user_id', userId)
          .order('started_at', { ascending: false })
          .limit(8)
      )

      const fetchActiveSessions = async (selectClause: string) => (
        supabase!
          .from('focus_sessions')
          .select(selectClause)
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .order('started_at', { ascending: true })
          .limit(10)
      )

      const [settingsResult, initialSessionsResult, countResult, initialActiveResult, loadedPrefs] = await Promise.all([
        supabase
          .from('user_settings')
          .select('focus_duration_minutes, short_break_minutes, long_break_minutes')
          .eq('user_id', userId)
          .maybeSingle(),
        fetchSessions(FULL_SESSION_SELECT),
        supabase
          .from('focus_sessions')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('status', 'completed'),
        fetchActiveSessions(FULL_SESSION_SELECT),
        loadStrictFocusPreferences(userId).catch(() => createDefaultStrictFocusPreferences()),
      ])

      const sessionsResult = initialSessionsResult.error && isMissingSchemaError(initialSessionsResult.error)
        ? await fetchSessions(BASE_SESSION_SELECT)
        : initialSessionsResult

      const activeResult = initialActiveResult.error && isMissingSchemaError(initialActiveResult.error)
        ? await fetchActiveSessions(BASE_SESSION_SELECT)
        : initialActiveResult

      if (!active) return

      setStrictPrefs(loadedPrefs)
      if (!loadedPrefs.onboardingCompleted) {
        setShowOnboardingModal(true)
      }

      const errors = [settingsResult.error, sessionsResult.error, countResult.error, activeResult.error]
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
      if (sessionsResult.error || countResult.error) {
        setHistoryError(
          `Unable to load recent focus sessions: ${[sessionsResult.error, countResult.error]
            .filter(Boolean)
            .map((item) => item?.message)
            .join('; ')}`,
        )
      }
      if (errors.length > 0) {
        setError(`Unable to load your focus workspace: ${errors.map((item) => item.message).join('; ')}`)
      } else {
        setError(storageError)
      }

      const localReportsMap = readSessionReportsMap(userId)
      if (settingsResult.data) setSettings(settingsResult.data)
      if (sessionsResult.data) {
        const typedSessions = (sessionsResult.data as unknown as FocusSession[]).map((s) => (
          mergeSessionWithLocalReport(s, localReportsMap)
        ))
        setSessions(typedSessions)
      }
      if (countResult.count !== null) setCompletedSessionCount(countResult.count)

      const activeSessions = (activeResult.data as unknown as FocusSession[] | null) ?? []
      const matchingActiveSession = storedTimer?.mode === 'focus'
        ? activeSessions.find((session) => session.id === storedTimer?.sessionId)
        : undefined
      const activeSessionToKeep = matchingActiveSession ?? activeSessions[0]

      if (matchingActiveSession && storedTimer) {
        const restoredTelemetry = readActiveSessionTelemetry(userId, matchingActiveSession.id)
          ?? createEmptySessionTelemetry(0)
        activeTelemetryRef.current = restoredTelemetry
        setActiveTelemetry(restoredTelemetry)
        setTimer(storedTimer)
        setNow(Date.now())
        setNotice('Your focus session was restored.')
      } else if (activeSessions.length > 0) {
        setInterruptedSession(activeSessionToKeep ?? activeSessions[0])
        setNotice('An unfinished session needs your attention before you can start another.')
        if (storedTimer) {
          try {
            persistTimer(userId, null)
          } catch {
            setError('The stale timer could not be cleared from this browser.')
          }
        }
      } else if (storedTimer && storedTimer.mode !== 'focus') {
        setTimer(storedTimer)
        setNow(Date.now())
        setNotice('Your break timer was restored.')
      } else if (storedTimer) {
        try {
          persistTimer(userId, null)
        } catch {
          setError('The finished timer could not be cleared from this browser.')
        }
      }

      const duplicateIds = activeSessions
        .filter((session) => session.id !== activeSessionToKeep?.id)
        .map((session) => session.id)
      if (duplicateIds.length > 0) {
        const { error: duplicateError } = await supabase
          .from('focus_sessions')
          .update({ status: 'abandoned', ended_at: new Date().toISOString() })
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .in('id', duplicateIds)
        if (!active) return
        if (duplicateError) {
          setError(`Multiple unfinished sessions were found and could not all be closed: ${duplicateError.message}`)
        }
      }

      setIsLoading(false)
    }

    void loadWorkspace().catch((loadError: unknown) => {
      if (!active) return
      const message = `Unable to load your focus workspace: ${getErrorMessage(loadError, 'Unexpected error.')}`
      setError(message)
      setHistoryError(message)
      setIsLoading(false)
    })

    return () => {
      active = false
    }
  }, [userId])

  useEffect(() => {
    if (timer?.phase !== 'running') return
    const intervalId = window.setInterval(() => {
      const currentTime = Date.now()
      setNow(currentTime)
      if (timer.mode !== 'focus' && timer.deadlineAt !== null && currentTime >= timer.deadlineAt) {
        try {
          persistTimer(userId, null)
          setTimer(null)
          setNotice('Break complete. Ready when you are.')
        } catch (storageError) {
          setError(`Break finished, but its saved state could not be cleared: ${getErrorMessage(storageError, 'Storage error.')}`)
          setTimer(null)
        }
      }
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [timer, userId])

  // Per-second session camera telemetry accumulator during running focus session
  useEffect(() => {
    if (!timer || timer.mode !== 'focus' || timer.phase !== 'running' || !timer.sessionId) {
      return
    }
    const sessionId = timer.sessionId
    const intervalId = window.setInterval(() => {
      const snap = cameraSnapshotRef.current
      const current = activeTelemetryRef.current
      let next: SessionTelemetry
      let currentEventType:
        | 'owner_verified'
        | 'looking_away'
        | 'no_face'
        | 'unknown_person'
        | 'camera_unavailable'
        | 'monitoring_interrupted'
      if (!snap.isMonitoring || snap.attentionStatus === 'checking') {
        next = { ...current, unavailableSeconds: current.unavailableSeconds + 1 }
        currentEventType = snap.isInterrupted ? 'monitoring_interrupted' : 'camera_unavailable'
      } else if (snap.identityStatus === 'unknown') {
        next = { ...current, distractedSeconds: current.distractedSeconds + 1 }
        currentEventType = 'unknown_person'
      } else if (snap.attentionStatus === 'focused') {
        next = { ...current, focusedSeconds: current.focusedSeconds + 1 }
        currentEventType = 'owner_verified'
      } else if (snap.attentionStatus === 'distracted') {
        next = { ...current, distractedSeconds: current.distractedSeconds + 1 }
        currentEventType = 'looking_away'
      } else {
        next = { ...current, notDetectedSeconds: current.notDetectedSeconds + 1 }
        currentEventType = 'no_face'
      }
      activeTelemetryRef.current = next
      setActiveTelemetry(next)
      persistActiveSessionTelemetry(userId, sessionId, next)

      if (lastMonitoringEventTypeRef.current !== currentEventType) {
        lastMonitoringEventTypeRef.current = currentEventType
        void recordFocusMonitoringEvidence({
          userId,
          sessionId,
          eventType: currentEventType,
          sourceComponent: 'mediapipe_camera',
          durationMs: 1000,
          metadata: {
            attentionStatus: snap.attentionStatus,
            identityStatus: snap.identityStatus,
            permissionState: snap.permissionState,
          },
        })
      }
    }, 1000)

    return () => window.clearInterval(intervalId)
  }, [timer, userId])

  const remainingMs = timer ? getRemainingMs(timer, now) : 0
  const focusActive = timer?.mode === 'focus' && Boolean(timer.sessionId)
  const expectedFocusActive = focusActive || Boolean(interruptedSession)

  useEffect(() => {
    if (isLoading) return
    let active = true
    const synchronizePolicy = async () => {
      try {
        const status = await syncExtensionPolicy(userId, expectedFocusActive)
        if (!active) return
        setExtensionStatus(status)
        setExtensionSyncError('')
      } catch (syncError: unknown) {
        if (!active) return
        const message = syncError instanceof Error
          ? syncError.message
          : 'Unable to synchronize focus-session browser policy.'
        setExtensionSyncError(message)
        try {
          const fallbackStatus = await getExtensionStatus()
          if (active) setExtensionStatus(fallbackStatus)
        } catch {
          if (active) setExtensionStatus(null)
        }
      }
    }
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void synchronizePolicy()
      }
    }
    const handleSyncRequest = () => {
      void synchronizePolicy()
    }
    const handleStatusEvent = (event: Event) => {
      const detail = (event as CustomEvent<ExtensionStatus | { error: string }>).detail
      if (!detail || !active) return
      if ('connected' in detail) {
        setExtensionStatus(detail)
        if (detail.policySynced && detail.userId === userId) {
          setExtensionSyncError('')
        }
      }
    }
    void synchronizePolicy()
    const intervalId = window.setInterval(() => void synchronizePolicy(), 30000)
    const statusPollId = window.setInterval(() => {
      void getExtensionStatus()
        .then((status) => {
          if (active) setExtensionStatus(status)
        })
        .catch(() => {
          if (active) setExtensionStatus(null)
        })
      void getWindowsEnforcerStatus()
        .then((winStatus) => {
          if (active) setEnforcerStatus(winStatus)
        })
        .catch(() => {
          if (active) setEnforcerStatus(null)
        })
    }, 6000)
    void getWindowsEnforcerStatus()
      .then((winStatus) => {
        if (active) setEnforcerStatus(winStatus)
      })
      .catch(() => undefined)
    window.addEventListener(EXTENSION_STATUS_EVENT, handleStatusEvent)
    window.addEventListener(EXTENSION_SYNC_REQUEST_EVENT, handleSyncRequest)
    window.addEventListener('focus', handleSyncRequest)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    return () => {
      active = false
      window.clearInterval(intervalId)
      window.clearInterval(statusPollId)
      window.removeEventListener(EXTENSION_STATUS_EVENT, handleStatusEvent)
      window.removeEventListener(EXTENSION_SYNC_REQUEST_EVENT, handleSyncRequest)
      window.removeEventListener('focus', handleSyncRequest)
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
    }
  }, [expectedFocusActive, isLoading, userId])

  useEffect(() => {
    const key = storageKey(userId)
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key) return
      if (!event.newValue) {
        setTimer(null)
        setInterruptedSession(null)
        return
      }
      try {
        const parsed: unknown = JSON.parse(event.newValue)
        if (isStoredTimerState(parsed, userId)) {
          setTimer(parsed)
          setNow(Date.now())
          setInterruptedSession(null)
        }
      } catch {
        // Ignore malformed external storage writes; loadWorkspace validates on mount.
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [userId])

  const connectAndSyncExtension = useCallback(async (): Promise<ExtensionStatus> => {
    const currentStatus = await getExtensionStatus()
    setExtensionStatus(currentStatus)
    const synced = await syncExtensionPolicy(userId, expectedFocusActive)
    setExtensionStatus(synced)
    setExtensionSyncError('')
    return synced
  }, [expectedFocusActive, userId])

  const completeOnboarding = useCallback(async (params: {
    cameraConsentGranted: boolean
    permittedSites: PermittedWebsite[]
    distractionSettings?: DistractionBlockerSettings
    codingEnabled?: boolean
  }) => {
    const saved = await saveStrictFocusOnboardingAndPreferences(userId, params)
    setStrictPrefs(saved)
    setShowOnboardingModal(false)
    window.dispatchEvent(new Event('coding-mode-settings-updated'))
    try {
      const synced = await syncExtensionPolicy(userId, expectedFocusActive)
      setExtensionStatus(synced)
      setExtensionSyncError('')
    } catch (syncError) {
      setExtensionSyncError(syncError instanceof Error
        ? syncError.message
        : 'Preferences saved, but Chrome extension synchronization is pending.')
    }
  }, [expectedFocusActive, userId])

  const revokeCameraConsent = useCallback(async () => {
    const updated = await saveStrictFocusOnboardingAndPreferences(userId, {
      cameraConsentGranted: false,
      permittedSites: strictPrefs.codingMode.permitted_sites,
      distractionSettings: strictPrefs.distractionBlocker,
      codingEnabled: strictPrefs.codingMode.enabled,
    })
    setStrictPrefs(updated)
    updateCameraSnapshot({
      isMonitoring: false,
      isStarting: false,
      attentionStatus: 'checking',
      identityStatus: 'unavailable',
      error: '',
    })
  }, [strictPrefs, updateCameraSnapshot, userId])

  const grantCameraConsent = useCallback(async () => {
    const updated = await saveStrictFocusOnboardingAndPreferences(userId, {
      cameraConsentGranted: true,
      permittedSites: strictPrefs.codingMode.permitted_sites,
      distractionSettings: strictPrefs.distractionBlocker,
      codingEnabled: strictPrefs.codingMode.enabled,
    })
    setStrictPrefs(updated)
  }, [strictPrefs, userId])

  const getSessionSummaryForSession = useCallback((session: FocusSession): SessionScoreSummary | null => {
    const reportsMap = readSessionReportsMap(userId)
    if (reportsMap[session.id]) {
      return reportsMap[session.id]
    }
    if (session.status === 'in_progress') return null
    if (typeof session.focus_percentage === 'number' && typeof session.star_rating === 'number') {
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
    return null
  }, [userId])

  const finishFocus = useCallback(async (status: 'completed' | 'abandoned') => {
    if (!timer || timer.mode !== 'focus' || !timer.sessionId || !supabase) return
    if (finishingRef.current) return

    finishingRef.current = true
    setIsSaving(true)
    setError('')
    try {
      const finishedAtMs = Date.now()
      const basePatch = createFinishedSessionPatch(status, timer, finishedAtMs)
      const currentTelemetry = { ...activeTelemetryRef.current }

      try {
        const metrics = await getBlockedAttemptMetrics(userId)
        const sessionStartMs = timer.startedAt ? Date.parse(timer.startedAt) : 0
        const eventsDuringSession = Array.isArray(metrics.recent) && Number.isFinite(sessionStartMs)
          ? metrics.recent.filter((event) => {
              const eventTime = Date.parse(event.timestamp)
              return Number.isFinite(eventTime) && eventTime >= sessionStartMs
            }).length
          : 0
        const deltaCount = Math.max(0, metrics.count - currentTelemetry.baselineBlockedCount)
        currentTelemetry.blockedAttemptCount = Math.max(deltaCount, eventsDuringSession)
      } catch {
        // Keep accumulated blockedAttemptCount if extension metrics query fails
      }

      const computedSummary = calculateSessionScore({
        sessionId: timer.sessionId,
        status,
        durationSeconds: basePatch.duration_seconds,
        telemetry: currentTelemetry,
        completedAt: basePatch.ended_at,
      })

      const { saved: finalSummary, alreadyRewarded } = saveSessionReportRecord(userId, computedSummary)

      const fullPatch = {
        ...basePatch,
        focused_seconds: finalSummary.focusedSeconds,
        distracted_seconds: finalSummary.distractedSeconds,
        not_detected_seconds: finalSummary.notDetectedSeconds,
        unavailable_seconds: finalSummary.unavailableSeconds,
        identity_alert_count: finalSummary.identityAlertCount,
        blocked_attempt_count: finalSummary.blockedAttemptCount,
        focus_percentage: finalSummary.focusPercentage,
        star_rating: finalSummary.starRating,
        reward_claimed_at: finalSummary.completedAt,
      }

      let updateResult = await supabase
        .from('focus_sessions')
        .update(fullPatch)
        .eq('id', timer.sessionId)
        .eq('user_id', userId)
        .eq('status', 'in_progress')
        .select(FULL_SESSION_SELECT)
        .maybeSingle()

      if (updateResult.error && isMissingSchemaError(updateResult.error)) {
        updateResult = await supabase
          .from('focus_sessions')
          .update(basePatch)
          .eq('id', timer.sessionId)
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .select(BASE_SESSION_SELECT)
          .maybeSingle()
      }

      if (updateResult.error) throw updateResult.error
      if (!updateResult.data) {
        throw new Error('This session is no longer active. Refresh the page to sync its status.')
      }

      const updatedSession = mergeSessionWithLocalReport(
        updateResult.data as unknown as FocusSession,
        { [finalSummary.sessionId]: finalSummary },
      )

      try {
        const synced = await syncExtensionPolicy(userId, false)
        setExtensionStatus(synced)
        setExtensionSyncError('')
      } catch (syncError: unknown) {
        setExtensionSyncError(syncError instanceof Error
          ? `Session saved, but Chrome restrictions could not be confirmed as removed: ${syncError.message}`
          : 'Session saved, but Chrome restrictions could not be confirmed as removed.')
      }

      void completeFocusSessionInEnforcer({
        userId,
        sessionId: timer.sessionId,
        startedAt: timer.startedAt ?? new Date(finishedAtMs - basePatch.duration_seconds * 1000).toISOString(),
        endedAt: basePatch.ended_at,
        status,
        policyVersion: 1,
        policyHash: activePolicyHashRef.current,
        policySnapshot: {
          defaultDeny: true,
          permittedDomains: strictPrefs.codingMode.permitted_sites
            .filter((s) => s.enabled)
            .map((s) => s.domain),
        },
        totalDurationSeconds: finalSummary.effectiveDurationSeconds,
        verifiedFocusedSeconds: finalSummary.focusedSeconds,
        lookingAwaySeconds: finalSummary.distractedSeconds,
        noFaceSeconds: finalSummary.notDetectedSeconds,
        unknownPersonSeconds: 0,
        cameraUnavailableSeconds: finalSummary.unavailableSeconds,
        monitoringInterruptedSeconds: 0,
        websiteBlockCount: finalSummary.blockedAttemptCount,
        applicationBlockCount: 0,
        tamperEventCount: 0,
        insufficientMonitoringData: finalSummary.isInsufficientData,
        focusPercentage: finalSummary.focusPercentage,
        starRating: finalSummary.starRating,
        enforcementLayersUsed: activeEnforcementLayersRef.current,
      }).catch(() => undefined)

      clearActiveSessionTelemetry(userId, timer.sessionId)
      const resetTelemetry = createEmptySessionTelemetry(0)
      activeTelemetryRef.current = resetTelemetry
      setActiveTelemetry(resetTelemetry)

      setTimer(null)
      setInterruptedSession(null)
      setSessions((current) => [
        updatedSession,
        ...current.filter((session) => session.id !== updatedSession.id),
      ].slice(0, 8))
      try {
        persistTimer(userId, null)
      } catch (storageError) {
        setError(`Session saved, but its local timer copy could not be cleared: ${getErrorMessage(storageError, 'Storage error.')}`)
      }
      if (status === 'completed') {
        setCompletedSessionCount((count) => count + 1)
        setNotice(`Focus session completed! Earned ${finalSummary.starRating} star${finalSummary.starRating === 1 ? '' : 's'} (${finalSummary.focusPercentage}% focus).`)
        if (!alreadyRewarded) {
          setCompletedSessionSummary(finalSummary)
        }
      } else {
        setNotice('Focus session stopped and saved.')
      }
    } catch (finishError) {
      setError(`Unable to save this session: ${getErrorMessage(finishError, 'Unexpected error.')}`)
      throw finishError
    } finally {
      finishingRef.current = false
      setIsSaving(false)
    }
  }, [strictPrefs.codingMode.permitted_sites, timer, userId])

  const complete = useCallback(async () => {
    if (!timer) return
    if (timer.mode !== 'focus') {
      try {
        persistTimer(userId, null)
      } catch (storageError) {
        setError(`Unable to clear the break timer: ${getErrorMessage(storageError, 'Browser storage error.')}`)
        return
      }
      setTimer(null)
      setNotice('Break complete. Ready when you are.')
      return
    }
    await finishFocus('completed')
  }, [finishFocus, timer, userId])

  const startFocus = useCallback(async () => {
    if (startingRef.current || timer || interruptedSession || isLoading || !supabase) return
    if (!strictPrefs.onboardingCompleted) {
      setShowOnboardingModal(true)
      setError('Review and agree to the Strict Focus Mode setup once before starting your first focus session.')
      return
    }
    startingRef.current = true
    setIsStarting(true)
    setError('')
    setNotice('')

    const key = storageKey(userId)
    try {
      localStorage.setItem(key, '')
      localStorage.removeItem(key)
    } catch (storageError) {
      setError(`Browser storage is required to safely restore a timer: ${getErrorMessage(storageError, 'Storage is unavailable.')}`)
      startingRef.current = false
      setIsStarting(false)
      return
    }

    try {
      const { data: existing, error: existingError } = await supabase
        .from('focus_sessions')
        .select(BASE_SESSION_SELECT)
        .eq('user_id', userId)
        .eq('status', 'in_progress')
        .limit(1)
        .maybeSingle()
      if (existingError) throw existingError
      if (existing) {
        setInterruptedSession(existing)
        setError('An unfinished session already exists. Recover or stop it before starting another.')
        return
      }

      try {
        const currentStatus = await getExtensionStatus()
        setExtensionStatus(currentStatus)
        if (!currentStatus.connected) {
          throw new Error('The Chrome extension did not confirm an active connection.')
        }
        const preflightStatus = await syncExtensionPolicy(userId, false)
        setExtensionStatus(preflightStatus)
        if (preflightStatus.userId !== userId || preflightStatus.policySynced !== true) {
          throw new Error('The Chrome extension policy owner or synchronization state could not be verified.')
        }
        setExtensionSyncError('')
      } catch (extensionCheckError: unknown) {
        const message = getErrorMessage(extensionCheckError, 'The Chrome extension is not connected.')
        setExtensionSyncError(message)
        throw new Error(
          `The focus session was not started because strict Chrome enforcement could not be confirmed: ${message}`,
          { cause: extensionCheckError },
        )
      }

      let baselineBlockedCount = 0
      try {
        const initialMetrics = await getBlockedAttemptMetrics(userId)
        baselineBlockedCount = initialMetrics.count
      } catch {
        baselineBlockedCount = 0
      }

      const startedAt = new Date().toISOString()
      const { data, error: insertError } = await supabase
        .from('focus_sessions')
        .insert({
          user_id: userId,
          started_at: startedAt,
          status: 'in_progress',
          duration_seconds: 0,
        })
        .select(BASE_SESSION_SELECT)
        .single()
      if (insertError) throw insertError

      const durationMs = getDurationMs(settings, 'focus')
      const nextTimer = createRunningTimer('focus', durationMs, Date.now(), data.id, data.started_at)
      try {
        persistTimer(userId, nextTimer)
      } catch (storageError) {
        const { data: stoppedSession, error: cleanupError } = await supabase
          .from('focus_sessions')
          .update({ status: 'abandoned', ended_at: new Date().toISOString() })
          .eq('id', data.id)
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .select('id')
          .maybeSingle()
        if (cleanupError || !stoppedSession) {
          throw new Error(
            `The timer could not be saved locally and its session could not be stopped. Recover it before starting another session${cleanupError ? `: ${cleanupError.message}` : '.'}`,
            { cause: storageError },
          )
        }
        throw new Error(
          `The timer could not be saved in this browser, so the new session was stopped: ${getErrorMessage(storageError, 'Storage error.')}`,
          { cause: storageError },
        )
      }

      try {
        const activeStatus = await syncExtensionPolicy(userId, true)
        setExtensionStatus(activeStatus)
        setExtensionSyncError('')
      } catch (extensionError: unknown) {
        setExtensionSyncError(extensionError instanceof Error
          ? extensionError.message
          : 'Chrome focus-policy synchronization failed.')
        const { data: stoppedSession, error: cleanupError } = await supabase
          .from('focus_sessions')
          .update({ status: 'abandoned', ended_at: new Date().toISOString() })
          .eq('id', data.id)
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .select(BASE_SESSION_SELECT)
          .maybeSingle()
        if (cleanupError || !stoppedSession) {
          setInterruptedSession(data)
          try {
            persistTimer(userId, null)
          } catch (storageError) {
            setError(`Chrome enforcement was not confirmed, and the saved timer could not be cleared: ${getErrorMessage(storageError, 'Storage error.')}`)
            return
          }
          throw new Error(
            `Chrome enforcement was not confirmed, and the session could not be stopped. Recover it before proceeding${cleanupError ? `: ${cleanupError.message}` : '.'}`,
            { cause: extensionError },
          )
        }

        setSessions((current) => [stoppedSession, ...current.filter((session) => session.id !== stoppedSession.id)].slice(0, 8))
        try {
          await syncExtensionPolicy(userId, false)
          setExtensionSyncError('')
        } catch (syncError: unknown) {
          setExtensionSyncError(syncError instanceof Error
            ? syncError.message
            : 'Unable to confirm removal of the stopped session policy.')
        }
        try {
          persistTimer(userId, null)
        } catch (storageError) {
          setError(`Chrome enforcement was not confirmed. The session was stopped, but its saved timer could not be cleared: ${getErrorMessage(storageError, 'Storage error.')}`)
          return
        }
        throw new Error(
          `The focus session was not started because Chrome enforcement could not be confirmed: ${getErrorMessage(extensionError, 'Extension synchronization failed.')}`,
          { cause: extensionError },
        )
      }

      const initialTelemetry = createEmptySessionTelemetry(baselineBlockedCount)
      activeTelemetryRef.current = initialTelemetry
      setActiveTelemetry(initialTelemetry)
      persistActiveSessionTelemetry(userId, data.id, initialTelemetry)
      lastMonitoringEventTypeRef.current = null

      const permittedDomains = strictPrefs.codingMode.permitted_sites
        .filter((s) => s.enabled)
        .map((s) => s.domain)
      const blockedDomains = getEnabledDistractionSites(
        strictPrefs.distractionBlocker.categories,
        strictPrefs.distractionBlocker.custom_sites,
      ).map((s) => s.domain)
      const blockedApps = strictPrefs.distractionBlocker.blocked_applications
        ?? DEFAULT_BLOCKED_APPLICATIONS

      void lockFocusSessionInEnforcer({
        userId,
        sessionId: data.id,
        policyVersion: 1,
        defaultDeny: true,
        permittedDomains,
        blockedDomains,
        blockedApplications: blockedApps,
        durationSeconds: Math.round(durationMs / 1000),
        enforcementMode: 'strict_enforced',
        extensionConnected: true,
      }).then((lockRes) => {
        activePolicyHashRef.current = lockRes.policyHash
        activeEnforcementLayersRef.current = lockRes.activeEnforcementLayers
        void getWindowsEnforcerStatus().then((st) => setEnforcerStatus(st)).catch(() => undefined)
      }).catch(() => undefined)

      setTimer(nextTimer)
      setNow(Date.now())
      setSessions((current) => [data, ...current.filter((session) => session.id !== data.id)].slice(0, 8))
      setNotice('Strict focus session started. Default-deny Chrome website restrictions are active.')
    } catch (startError) {
      setError(`Unable to start a focus session: ${getErrorMessage(startError, 'Unexpected error.')}`)
    } finally {
      startingRef.current = false
      setIsStarting(false)
    }
  }, [interruptedSession, isLoading, settings, strictPrefs, timer, userId])

  const startBreak = useCallback((mode: Extract<FocusMode, 'short_break' | 'long_break'>) => {
    if (startingRef.current || timer || interruptedSession || isLoading) return
    setError('')
    setNotice('')
    const durationMs = getDurationMs(settings, mode)
    const nextTimer = createRunningTimer(mode, durationMs, Date.now())
    try {
      persistTimer(userId, nextTimer)
      setTimer(nextTimer)
      setNotice(mode === 'short_break' ? 'Short break started.' : 'Long break started.')
    } catch (storageError) {
      setError(`Unable to save this break timer: ${getErrorMessage(storageError, 'Browser storage error.')}`)
    }
  }, [interruptedSession, isLoading, settings, timer, userId])

  const pause = useCallback(async () => {
    if (!timer || timer.phase !== 'running') return
    const pausedAt = Date.now()
    const remaining = getRemainingMs(timer, pausedAt)
    const pausedTimer = pauseTimer(timer, pausedAt)
    let storageErrorMessage = ''
    try {
      persistTimer(userId, pausedTimer)
    } catch (storageError) {
      storageErrorMessage = `Timer paused, but browser recovery could not be saved: ${getErrorMessage(storageError, 'Storage error.')}`
    }
    setTimer(pausedTimer)
    setNow(Date.now())
    setError(storageErrorMessage)
    setNotice('Timer paused. Strict Chrome website restrictions remain active until the session ends.')

    if (timer.mode === 'focus' && timer.sessionId && supabase) {
      const elapsedSeconds = Math.floor((timer.durationMs - remaining) / 1000)
      setIsSaving(true)
      try {
        const { data, error: saveError } = await supabase
          .from('focus_sessions')
          .update({ duration_seconds: Math.max(0, elapsedSeconds) })
          .eq('id', timer.sessionId)
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .select(BASE_SESSION_SELECT)
          .maybeSingle()
        if (saveError) throw saveError
        if (!data) throw new Error('This session is no longer active.')
        setSessions((current) => current.map((session) => session.id === data.id ? { ...session, ...data } : session))
      } catch (saveError) {
        setError(`Timer is paused locally, but progress could not be saved to Supabase: ${getErrorMessage(saveError, 'Unexpected error.')}`)
      } finally {
        setIsSaving(false)
      }
    }
  }, [timer, userId])

  const resume = useCallback(() => {
    if (!timer || timer.phase !== 'paused') return
    const runningTimer = resumeTimer(timer, Date.now())
    try {
      persistTimer(userId, runningTimer)
    } catch (storageError) {
      setError(`Unable to safely resume this timer: ${getErrorMessage(storageError, 'Storage error.')}`)
      return
    }
    setTimer(runningTimer)
    setNow(Date.now())
    setError('')
    setNotice('Timer resumed.')
  }, [timer, userId])

  const stop = useCallback(async () => {
    if (!timer) return
    if (timer.mode === 'focus') {
      await finishFocus('abandoned')
      return
    }
    try {
      persistTimer(userId, null)
    } catch (storageError) {
      setError(`Break stopped, but its saved state could not be cleared: ${getErrorMessage(storageError, 'Storage error.')}`)
      throw storageError
    }
    setTimer(null)
    setNotice('Break stopped.')
  }, [finishFocus, timer, userId])

  const dismissInterrupted = useCallback(async () => {
    if (!interruptedSession || !supabase) return
    setIsSaving(true)
    setError('')
    try {
      const endedAt = new Date().toISOString()
      const { data, error: dismissError } = await supabase
        .from('focus_sessions')
        .update({ status: 'abandoned', ended_at: endedAt })
        .eq('id', interruptedSession.id)
        .eq('user_id', userId)
        .eq('status', 'in_progress')
        .select(BASE_SESSION_SELECT)
        .maybeSingle()
      if (dismissError) throw dismissError
      if (!data) throw new Error('This session is no longer active.')
      try {
        const synced = await syncExtensionPolicy(userId, false)
        setExtensionStatus(synced)
        setExtensionSyncError('')
      } catch (syncError: unknown) {
        setExtensionSyncError(syncError instanceof Error
          ? `The interrupted session was stopped, but Chrome policy removal could not be confirmed: ${syncError.message}`
          : 'The interrupted session was stopped, but Chrome policy removal could not be confirmed.')
      }
      clearActiveSessionTelemetry(userId, interruptedSession.id)
      setSessions((current) => [data, ...current.filter((session) => session.id !== data.id)].slice(0, 8))
      setInterruptedSession(null)
      setNotice('The interrupted session was safely marked as stopped.')
      try {
        persistTimer(userId, null)
      } catch (storageError) {
        setError(`The session was stopped, but its local timer copy could not be cleared: ${getErrorMessage(storageError, 'Storage error.')}`)
      }
    } catch (dismissError) {
      setError(`Unable to recover the interrupted session: ${getErrorMessage(dismissError, 'Unexpected error.')}`)
    } finally {
      setIsSaving(false)
    }
  }, [interruptedSession, userId])

  useEffect(() => {
    if (!timer || remainingMs > 0) return
    if (timer.mode !== 'focus') return
    if (autoCompletedSessionRef.current === timer.sessionId) return
    autoCompletedSessionRef.current = timer.sessionId
    void complete().catch(() => {
      // The completion error is shown by complete; the user can retry it from the timer controls.
    })
  }, [complete, remainingMs, timer, userId])

  const clearMessages = useCallback(() => {
    setError('')
    setNotice('')
  }, [])
  const applySettings = useCallback((nextSettings: FocusSettings) => {
    setSettings(nextSettings)
  }, [])

  const openOnboardingModal = useCallback(() => setShowOnboardingModal(true), [])
  const closeOnboardingModal = useCallback(() => setShowOnboardingModal(false), [])
  const dismissCompletedSessionSummary = useCallback(() => setCompletedSessionSummary(null), [])
  const openSessionSummary = useCallback((summary: SessionScoreSummary) => {
    setCompletedSessionSummary(summary)
  }, [])

  const isExtensionConnected = Boolean(extensionStatus?.connected)
  const isPolicySynchronized = Boolean(
    extensionStatus?.connected
      && extensionStatus.userId === userId
      && extensionStatus.policySynced === true,
  )

  const value = useMemo(() => ({
    settings,
    sessions,
    completedSessionCount,
    applySettings,
    timer,
    remainingMs,
    isLoading,
    isStarting,
    isSaving,
    error,
    historyError,
    extensionSyncError,
    notice,
    interruptedSession,
    strictPrefs,
    showOnboardingModal,
    openOnboardingModal,
    closeOnboardingModal,
    completeOnboarding,
    refreshStrictPrefs,
    extensionStatus,
    enforcerStatus,
    isExtensionConnected,
    isPolicySynchronized,
    connectAndSyncExtension,
    cameraSnapshot,
    updateCameraSnapshot,
    recordIdentityAlertEpisode,
    revokeCameraConsent,
    grantCameraConsent,
    activeTelemetry,
    completedSessionSummary,
    dismissCompletedSessionSummary,
    openSessionSummary,
    getSessionSummaryForSession,
    startFocus,
    startBreak,
    pause,
    resume,
    stop,
    complete,
    dismissInterrupted,
    clearMessages,
  }), [
    settings,
    sessions,
    completedSessionCount,
    applySettings,
    timer,
    remainingMs,
    isLoading,
    isStarting,
    isSaving,
    error,
    historyError,
    extensionSyncError,
    notice,
    interruptedSession,
    strictPrefs,
    showOnboardingModal,
    openOnboardingModal,
    closeOnboardingModal,
    completeOnboarding,
    refreshStrictPrefs,
    extensionStatus,
    enforcerStatus,
    isExtensionConnected,
    isPolicySynchronized,
    connectAndSyncExtension,
    cameraSnapshot,
    updateCameraSnapshot,
    recordIdentityAlertEpisode,
    revokeCameraConsent,
    grantCameraConsent,
    activeTelemetry,
    completedSessionSummary,
    dismissCompletedSessionSummary,
    openSessionSummary,
    getSessionSummaryForSession,
    startFocus,
    startBreak,
    pause,
    resume,
    stop,
    complete,
    dismissInterrupted,
    clearMessages,
  ])

  return (
    <FocusSessionContext.Provider value={value}>
      {children}
    </FocusSessionContext.Provider>
  )
}
