import { createContext, useContext } from 'react'
import type { EnforcerServiceStatus } from '../enforcer/windowsEnforcerClient'
import type { ExtensionStatus } from '../filters/codingModeExtension'
import type { PermittedWebsite } from '../filters/codingMode'
import type { DistractionBlockerSettings } from '../filters/distractionBlocker'
import type { StrictFocusUserPreferences } from '../filters/strictFocusPreferences'
import type { AttentionStatus, FaceIdentityStatus } from './focusMonitor'
import type {
  FocusMode,
  FocusSession,
  FocusSettings,
  TimerState,
} from './focusTimer'
import type { SessionScoreSummary, SessionTelemetry } from './sessionScoring'

export interface CameraMonitorSnapshot {
  isMonitoring: boolean
  isStarting: boolean
  isInterrupted?: boolean
  attentionStatus: AttentionStatus
  identityStatus: FaceIdentityStatus
  permissionState: 'prompt' | 'granted' | 'denied' | 'unavailable'
  error: string
}

export interface FocusSessionContextValue {
  settings: FocusSettings
  sessions: FocusSession[]
  completedSessionCount: number
  applySettings: (settings: FocusSettings) => void
  timer: TimerState | null
  remainingMs: number
  isLoading: boolean
  isStarting: boolean
  isSaving: boolean
  error: string
  historyError: string
  extensionSyncError: string
  notice: string
  interruptedSession: FocusSession | null
  strictPrefs: StrictFocusUserPreferences
  showOnboardingModal: boolean
  openOnboardingModal: () => void
  closeOnboardingModal: () => void
  completeOnboarding: (params: {
    cameraConsentGranted: boolean
    permittedSites: PermittedWebsite[]
    distractionSettings?: DistractionBlockerSettings
    codingEnabled?: boolean
  }) => Promise<void>
  refreshStrictPrefs: () => Promise<void>
  extensionStatus: ExtensionStatus | null
  enforcerStatus: EnforcerServiceStatus | null
  isExtensionConnected: boolean
  isPolicySynchronized: boolean
  connectAndSyncExtension: () => Promise<ExtensionStatus>
  cameraSnapshot: CameraMonitorSnapshot
  updateCameraSnapshot: (snapshot: Partial<CameraMonitorSnapshot>) => void
  recordIdentityAlertEpisode: () => void
  revokeCameraConsent: () => Promise<void>
  grantCameraConsent: () => Promise<void>
  activeTelemetry: SessionTelemetry
  completedSessionSummary: SessionScoreSummary | null
  dismissCompletedSessionSummary: () => void
  openSessionSummary: (summary: SessionScoreSummary) => void
  getSessionSummaryForSession: (session: FocusSession) => SessionScoreSummary | null
  startFocus: () => Promise<void>
  startBreak: (mode: Extract<FocusMode, 'short_break' | 'long_break'>) => void
  pause: () => Promise<void>
  resume: () => void
  stop: () => Promise<void>
  complete: () => Promise<void>
  dismissInterrupted: () => Promise<void>
  clearMessages: () => void
}

export const FocusSessionContext = createContext<FocusSessionContextValue | null>(null)

export function useFocusSession() {
  const context = useContext(FocusSessionContext)
  if (!context) throw new Error('useFocusSession must be used within FocusSessionProvider')
  return context
}
