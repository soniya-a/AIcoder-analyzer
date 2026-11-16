import { useState } from 'react'
import {
  Camera,
  Check,
  CircleHelp,
  Clock3,
  Coffee,
  Pause,
  Play,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TimerReset,
} from 'lucide-react'
import { useFocusSession } from '../focus/FocusSessionContext'
import { formatRemainingTime } from '../focus/focusTimer'
import { HolographicClock } from './HolographicClock'
import { StatusMessage } from './StatusMessage'

const RING_RADIUS = 105
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

function getModeLabel(mode: string) {
  if (mode === 'short_break') return 'Short break'
  if (mode === 'long_break') return 'Long break'
  return 'Strict Focus Mode'
}

export function FocusTimerPanel({ compact = false }: { compact?: boolean }) {
  const {
    settings,
    timer,
    remainingMs,
    isLoading,
    isStarting,
    isSaving,
    error,
    extensionSyncError,
    notice,
    interruptedSession,
    isExtensionConnected,
    isPolicySynchronized,
    connectAndSyncExtension,
    cameraSnapshot,
    strictPrefs,
    openOnboardingModal,
    startFocus,
    startBreak,
    pause,
    resume,
    stop,
    complete,
    dismissInterrupted,
    clearMessages,
  } = useFocusSession()
  const [confirmingStopKey, setConfirmingStopKey] = useState('')
  const [isConnectingExtension, setIsConnectingExtension] = useState(false)
  const timerKey = timer?.sessionId ?? timer?.mode ?? 'idle'
  const confirmingStop = confirmingStopKey === timerKey
  const progress = timer ? 1 - remainingMs / timer.durationMs : 0
  const strokeOffset = RING_LENGTH * (1 - Math.min(1, Math.max(0, progress)))
  const isFocus = timer?.mode === 'focus'

  const sessionStateLabel = isLoading
    ? 'Loading'
    : timer?.phase === 'running'
      ? 'In progress'
      : timer?.phase === 'paused'
        ? 'Paused'
        : interruptedSession
          ? 'Needs recovery'
          : 'Ready'

  async function stopTimer() {
    if (!confirmingStop && isFocus) {
      setConfirmingStopKey(timerKey)
      return
    }
    setConfirmingStopKey('')
    clearMessages()
    await stop().catch(() => undefined)
  }

  async function handleConnectExtension() {
    setIsConnectingExtension(true)
    clearMessages()
    try {
      await connectAndSyncExtension()
    } catch {
      // Error is surfaced by FocusSessionProvider
    } finally {
      setIsConnectingExtension(false)
    }
  }

  return (
    <section
      className={`surface timer-panel${compact ? ' timer-panel-compact' : ''}`}
      aria-label="Strict Focus Mode timer"
    >
      <header className="timer-panel-header">
        <div>
          <p className="eyebrow">Strict Focus Mode</p>
          <h2>{timer ? getModeLabel(timer.mode) : 'Strict Focus Mode'}</h2>
        </div>
        <span className={`timer-status${timer?.phase === 'running' ? ' timer-status-running' : ''}`}>
          <span className="status-dot" />
          {sessionStateLabel}
        </span>
      </header>

      <div className="strict-status-grid" aria-label="Strict Focus Mode readiness status">
        <div
          className={`strict-status-item ${
            isExtensionConnected ? 'strict-status-item--ok' : 'strict-status-item--bad'
          }`}
        >
          <Puzzle size={16} aria-hidden="true" />
          <div>
            <small>Chrome Extension</small>
            <strong>{isExtensionConnected ? 'Extension connected' : 'Extension disconnected'}</strong>
          </div>
        </div>

        <div
          className={`strict-status-item ${
            cameraSnapshot.isMonitoring
              ? 'strict-status-item--ok'
              : cameraSnapshot.permissionState === 'denied'
                ? 'strict-status-item--bad'
                : 'strict-status-item--warn'
          }`}
        >
          <Camera size={16} aria-hidden="true" />
          <div>
            <small>Camera Monitoring</small>
            <strong>
              {cameraSnapshot.isMonitoring
                ? `Camera monitoring active (${
                    cameraSnapshot.attentionStatus === 'focused'
                      ? 'Green'
                      : cameraSnapshot.attentionStatus === 'distracted'
                        ? 'Yellow'
                        : cameraSnapshot.attentionStatus === 'not_detected'
                          ? 'Red'
                          : 'Checking'
                  })`
                : cameraSnapshot.isStarting
                  ? 'Starting camera…'
                  : 'Camera monitoring inactive'}
            </strong>
          </div>
        </div>

        <div
          className={`strict-status-item ${
            isPolicySynchronized ? 'strict-status-item--ok' : 'strict-status-item--warn'
          }`}
        >
          <ShieldCheck size={16} aria-hidden="true" />
          <div>
            <small>Website Policy</small>
            <strong>
              {isPolicySynchronized ? 'Policy synchronized' : 'Policy not synchronized'}
            </strong>
          </div>
        </div>

        <div
          className={`strict-status-item ${
            timer?.phase === 'running' ? 'strict-status-item--ok' : 'strict-status-item--idle'
          }`}
        >
          <Clock3 size={16} aria-hidden="true" />
          <div>
            <small>Current Session State</small>
            <strong>{sessionStateLabel}</strong>
          </div>
        </div>
      </div>

      {(!isExtensionConnected || !isPolicySynchronized || !strictPrefs.onboardingCompleted) && (
        <div className="strict-quick-bar">
          {(!isExtensionConnected || !isPolicySynchronized) && (
            <button
              type="button"
              className="button-secondary"
              disabled={isConnectingExtension || isStarting}
              onClick={() => void handleConnectExtension()}
            >
              <RefreshCw size={14} />
              {isConnectingExtension ? 'Connecting & syncing…' : 'Connect & sync extension'}
            </button>
          )}
          {!strictPrefs.onboardingCompleted && (
            <button
              type="button"
              className="button-secondary"
              onClick={openOnboardingModal}
            >
              Complete initial setup & agreement
            </button>
          )}
        </div>
      )}

      {interruptedSession && !timer && (
        <div className="recovery-callout">
          <div className="recovery-copy">
            <strong>An unfinished session was found</strong>
            <span>
              Started {new Date(interruptedSession.started_at).toLocaleString()}. Its saved timer state is unavailable,
              so it has not been resumed.
            </span>
          </div>
          <button
            className="button-secondary"
            type="button"
            disabled={isSaving}
            onClick={() => {
              clearMessages()
              void dismissInterrupted()
            }}
          >
            <RotateCcw size={14} />
            {isSaving ? 'Saving…' : 'Mark stopped'}
          </button>
        </div>
      )}

      <div className="timer-main">
        <div className="timer-ring-wrap">
          <HolographicClock
            variant="focus"
            progress={progress}
            phase={timer?.phase ?? 'idle'}
            mode={timer?.mode ?? 'focus'}
          />
          <svg className="timer-ring" viewBox="0 0 240 240" aria-hidden="true">
            <circle className="timer-ring-track" cx="120" cy="120" r={RING_RADIUS} />
            <circle
              className="timer-ring-progress"
              cx="120"
              cy="120"
              r={RING_RADIUS}
              strokeDasharray={RING_LENGTH}
              strokeDashoffset={strokeOffset}
            />
          </svg>
          <div className="timer-digits" aria-live="off">
            <span className="timer-time">{timer ? formatRemainingTime(remainingMs) : '--:--'}</span>
            <span className="timer-caption">
              {timer?.phase === 'paused' ? 'PAUSED' : timer ? 'REMAINING' : 'READY WHEN YOU ARE'}
            </span>
          </div>
        </div>
        <div className="timer-side">
          <div className="timer-session-detail">
            <span className="timer-detail-icon"><Clock3 size={16} /></span>
            <span><strong>Focus duration</strong><small>{settings.focus_duration_minutes} minutes</small></span>
          </div>
          <div className="timer-session-detail">
            <span className="timer-detail-icon"><Coffee size={16} /></span>
            <span><strong>Breaks</strong><small>{settings.short_break_minutes} min short · {settings.long_break_minutes} min long</small></span>
          </div>
          <div className="timer-private-note">
            <CircleHelp size={14} />
            <span>
              Starting a focus session automatically activates default-deny website blocking in this Chrome profile and scores screen-facing focus.
            </span>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="timer-loading" aria-live="polite">
          <span className="spinner" />
          <span>Loading your settings and session history…</span>
        </div>
      ) : interruptedSession && !timer ? (
        <div className="timer-recovery-info">
          <CircleHelp size={15} />
          <span>Mark the interrupted session as stopped above before starting another timer.</span>
        </div>
      ) : !timer ? (
        <div className="timer-actions timer-actions-idle">
          <button
            className="button-primary timer-start-button"
            type="button"
            disabled={isStarting}
            onClick={() => {
              clearMessages()
              void startFocus()
            }}
          >
            <Play size={16} fill="currentColor" />
            {isStarting ? 'Verifying & starting…' : 'Start focus session'}
          </button>
          <div className="timer-break-actions">
            <button className="button-secondary" type="button" disabled={isStarting} onClick={() => startBreak('short_break')}>
              <Coffee size={15} /> Short break
            </button>
            <button className="button-secondary" type="button" disabled={isStarting} onClick={() => startBreak('long_break')}>
              <Coffee size={15} /> Long break
            </button>
          </div>
        </div>
      ) : (
        <div className="timer-actions">
          {timer.phase === 'running' ? (
            <button
              className="button-primary timer-start-button"
              type="button"
              disabled={isSaving}
              onClick={() => {
                clearMessages()
                void pause()
              }}
            >
              <Pause size={16} fill="currentColor" />
              Pause
            </button>
          ) : (
            <button
              className="button-primary timer-start-button"
              type="button"
              disabled={isSaving}
              onClick={() => {
                clearMessages()
                resume()
              }}
            >
              <Play size={16} fill="currentColor" />
              Resume
            </button>
          )}
          {isFocus && (
            <button
              className="button-secondary"
              type="button"
              disabled={isSaving}
              onClick={() => {
                clearMessages()
                void complete().catch(() => undefined)
              }}
            >
              <Check size={15} /> Complete session
            </button>
          )}
          <button
            className={`button-secondary${confirmingStop ? ' button-stop-confirm' : ''}`}
            type="button"
            disabled={isSaving}
            onClick={() => void stopTimer()}
          >
            <TimerReset size={15} />
            {confirmingStop ? 'Confirm stop' : isFocus ? 'Stop session' : 'Stop break'}
          </button>
        </div>
      )}

      {(error || notice) && (
        <div className="timer-messages">
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          {!error && notice && <StatusMessage kind="success">{notice}</StatusMessage>}
        </div>
      )}
      {(isFocus || interruptedSession) && extensionSyncError && (
        <StatusMessage kind="error">
          Chrome focus restrictions are not confirmed: {extensionSyncError}
        </StatusMessage>
      )}
      {!error && timer?.mode === 'focus' && timer.phase === 'running' && (
        <p className="timer-footnote">
          Strict Focus Mode is active. Only approved coding websites are reachable in this Chrome profile until the session completes or stops.
        </p>
      )}
    </section>
  )
}
