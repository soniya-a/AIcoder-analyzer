import { useEffect, useRef, useState } from 'react'
import { LockKeyhole, ShieldCheck } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import {
  endEmergencyUnlock,
  EXTENSION_STATUS_EVENT,
  getExtensionStatus,
  requestExtensionSync,
  startEmergencyUnlock,
  type ExtensionStatus,
} from '../filters/codingModeExtension'
import { executeDeliberateEmergencyRecovery } from '../enforcer/windowsEnforcerClient'
import { StatusMessage } from './StatusMessage'

const UNLOCK_DURATIONS = [5, 15, 30, 60]

function formatRemaining(unlockUntil: number, now: number): string {
  const remainingSeconds = Math.max(0, Math.ceil((unlockUntil - now) / 1000))
  const minutes = Math.floor(remainingSeconds / 60)
  const seconds = remainingSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function EmergencyUnlockCard() {
  const { user, reauthenticate } = useAuth()
  const [durationMinutes, setDurationMinutes] = useState(15)
  const [password, setPassword] = useState('')
  const [status, setStatus] = useState<ExtensionStatus | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [isLoading, setIsLoading] = useState(true)
  const [isUnlocking, setIsUnlocking] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [error, setError] = useState('')
  const [connectionError, setConnectionError] = useState('')
  const [notice, setNotice] = useState('')
  const mountedRef = useRef(true)
  const lastExpiredUnlockRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const nextStatus = await getExtensionStatus()
        if (active) {
          setStatus(nextStatus)
          setNow(Date.now())
          setConnectionError('')
        }
      } catch (statusError) {
        if (active) {
          setStatus(null)
          setConnectionError(statusError instanceof Error
            ? statusError.message
            : 'Unable to confirm the Chrome extension state.')
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }
    const handleExtensionEvent = (event: Event) => {
      const detail = (event as CustomEvent<ExtensionStatus | { error: string }>).detail
      if (!detail || !active) return
      if ('connected' in detail) {
        setStatus(detail)
        setNow(Date.now())
        setConnectionError('')
        setIsLoading(false)
      }
    }
    void refresh()
    window.addEventListener(EXTENSION_STATUS_EVENT, handleExtensionEvent)
    const intervalId = window.setInterval(() => {
      void refresh()
    }, 5000)
    return () => {
      active = false
      window.clearInterval(intervalId)
      window.removeEventListener(EXTENSION_STATUS_EVENT, handleExtensionEvent)
    }
  }, [])

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(intervalId)
  }, [])

  const unlockUntil = status?.userId === user?.id && status.unlockActive
    ? status.unlockUntil ?? null
    : null

  useEffect(() => {
    if (unlockUntil === null) {
      lastExpiredUnlockRef.current = null
      return
    }
    if (now < unlockUntil || lastExpiredUnlockRef.current === unlockUntil) return
    lastExpiredUnlockRef.current = unlockUntil
    void (async () => {
      try {
        const nextStatus = await getExtensionStatus()
        if (mountedRef.current) {
          setStatus(nextStatus)
          setNow(Date.now())
          setConnectionError('')
        }
        requestExtensionSync()
      } catch (statusError) {
        if (mountedRef.current) {
          setStatus(null)
          setConnectionError(statusError instanceof Error
            ? statusError.message
            : 'Unable to confirm the Chrome extension state.')
        }
      }
    })()
  }, [now, unlockUntil])

  async function requestUnlock() {
    if (!user || !password) {
      setError('Enter your account password to confirm this emergency unlock.')
      return
    }
    setIsUnlocking(true)
    setError('')
    setNotice('')
    try {
      const freshAccessToken = await reauthenticate(password)
      const nextStatus = await startEmergencyUnlock(user.id, durationMinutes, freshAccessToken)
      void executeDeliberateEmergencyRecovery({
        userId: user.id,
        sessionId: null,
        reason: `Password-verified emergency unlock for ${durationMinutes} minutes`,
        phraseConfirmed: true,
        coolingOffSeconds: 15,
      }).catch(() => undefined)
      setStatus(nextStatus)
      setNow(Date.now())
      setPassword('')
      setNotice(`Website restrictions are temporarily suspended for ${durationMinutes} minutes.`)
    } catch (unlockError) {
      setError(unlockError instanceof Error
        ? unlockError.message
        : 'Unable to verify your password or request the emergency unlock.')
    } finally {
      setIsUnlocking(false)
    }
  }

  async function restoreNow() {
    if (!user || isRestoring) return
    setIsRestoring(true)
    setError('')
    setNotice('')
    try {
      const nextStatus = await endEmergencyUnlock(user.id)
      setStatus(nextStatus)
      setNow(Date.now())
      setNotice('The emergency unlock ended. Current website policies were restored.')
    } catch (restoreError) {
      setError(restoreError instanceof Error
        ? restoreError.message
        : 'Unable to restore the current website policies.')
    } finally {
      setIsRestoring(false)
    }
  }

  return (
    <section className="surface emergency-unlock-card" aria-labelledby="emergency-unlock-title">
      <header className="emergency-unlock-heading">
        <div className="distraction-icon"><LockKeyhole size={18} aria-hidden="true" /></div>
        <div>
          <p className="eyebrow">Recovery control</p>
          <h2 id="emergency-unlock-title">Emergency unlock</h2>
        </div>
        <span className={`extension-status ${status?.connected && status.policySynced ? 'extension-status-connected' : ''}`}>
          <span />
          {!status?.connected
            ? 'Extension not connected'
            : status.policySynced
              ? 'Policy synchronized'
              : 'Policy needs verification'}
        </span>
      </header>

      <p className="coding-mode-description">
        Temporarily suspends Coding Mode and Distraction Blocker in this Chrome extension. Your saved website settings and Supabase sign-in are unchanged. Restrictions return automatically when time expires.
      </p>

      {unlockUntil !== null ? (
        <div className="unlock-active-state" role="status" aria-live="polite">
          <div>
            <strong>Restrictions temporarily suspended</strong>
            <span>Automatic restoration in {formatRemaining(unlockUntil, now)}</span>
          </div>
          <button
            className="button-secondary"
            type="button"
            disabled={isRestoring}
            onClick={() => void restoreNow()}
          >
            <ShieldCheck size={14} /> {isRestoring ? 'Restoring…' : 'Restore now'}
          </button>
        </div>
      ) : (
        <form
          className="unlock-controls"
          onSubmit={(event) => {
            event.preventDefault()
            void requestUnlock()
          }}
        >
          <label className="unlock-duration">
            <span>Unlock duration</span>
            <select
              value={durationMinutes}
              onChange={(event) => setDurationMinutes(Number(event.currentTarget.value))}
            >
              {UNLOCK_DURATIONS.map((duration) => (
                <option key={duration} value={duration}>{duration} minutes</option>
              ))}
            </select>
          </label>
          <label className="unlock-password">
            <span>Confirm account password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
          </label>
          <button
            className="button-secondary"
            type="submit"
            disabled={isLoading || isUnlocking || isRestoring || !status?.connected || status.userId !== user?.id}
          >
            <LockKeyhole size={14} /> {isUnlocking ? 'Verifying…' : 'Unlock temporarily'}
          </button>
        </form>
      )}

      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {connectionError && <StatusMessage kind="error">{connectionError}</StatusMessage>}
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      {status?.connected && !status.policySynced && (
        <StatusMessage kind="info">
          The extension is reachable, but its saved policy is stale or has not been re-verified. Keep the signed-in dashboard open to synchronize the active session before relying on enforcement.
        </StatusMessage>
      )}
      {!isLoading && !status?.connected && (
        <StatusMessage kind="info">
          Connect the unpacked Chrome extension in Filters before using emergency unlock. This control does not affect other browsers or desktop applications.
        </StatusMessage>
      )}
      {status?.connected && status.userId !== user?.id && (
        <StatusMessage kind="info">
          The extension has no active policy for this account. Connect or synchronize the current account in Filters first.
        </StatusMessage>
      )}
    </section>
  )
}
